import type { Db } from "@/backend/db";
import { readIds, RevisionConflict } from "@/backend/plan-store";
import { isPurchase, nameMerchants, readContext, type Context } from "@/backend/purchases/context";
import { countLeft, readUntidyMoves } from "@/backend/purchases/look";
import { loadAngles, loadSomeTags, saveSomeTags } from "@/backend/tag-store";
import { BooksProblem, type Change, type Left, type MoveLine, type Prepared } from "@/lib/assistant/books";
import { describeAll } from "@/lib/assistant/describe";
import type { PurchaseDelta } from "@/lib/purchase-delta";
import { isEqual } from "@/lib/rebase";
import { CATEGORY_SEPARATOR, getTransferAccount, isTransferTarget, NOT_SPENDING, TRANSFER, transferWith } from "@/lib/spending";
import type { OwnTags, ShopTags } from "@/lib/spending-tags";

/**
 * Sorts, describes and links purchases, however many there are, with a fixed number of
 * statements. What was there before is kept (`purchase_changes`), so all of it can be taken
 * back. One transaction: either everything happened, or nothing did.
 */

/** What the page has, and so needs to hear about. */
export interface Loaded {
  /** "2026-12", or "all". */
  months: string[];
  /** Single purchases from other months. */
  ids: string[];
}

export interface Changed {
  revision: number;
  /** The revision that `delta` leads on from. Null when something else came in between. */
  before: number | null;
  delta: PurchaseDelta;
}

interface Rule {
  plan_item_id: string | null;
  category_id: string | null;
  is_spending: boolean;
  is_transfer: boolean;
  other_account_id: string | null;
}
const NO_RULE: Rule = { plan_item_id: null, category_id: null, is_spending: true, is_transfer: false, other_account_id: null };
const RULE = "m.plan_item_id, m.category_id, m.is_spending, m.is_transfer, m.other_account_id";

/** What changed about one shop, or one purchase that differs from its shop. */
type Words =
  | { key: string; before: { rule: Rule; tags: ShopTags | null }; after: { rule: Rule; tags: ShopTags | null } }
  | { id: string; before: { tags: OwnTags | null }; after: { tags: OwnTags | null } };

interface Shop extends Rule {
  id: string;
  key: string;
}

// ---------------------------------------------------------------------------
// Finding what is meant
// ---------------------------------------------------------------------------

/** Shops by any name they go by: what the bank says, what they're called here, or their key. */
async function findShops(db: Db, names: string[]) {
  const wanted = [...new Set(names)];
  const rows = wanted.length === 0 ? [] : await db.query<Shop & { said: string }>(`
    with wanted as (select unnest($1::text[]) as said),
    known as (
      select distinct lower(btrim(label, E' \\t\\n\\r')) as name, merchant_id as id from transactions where merchant_id is not null
      union select m.key, m.id from merchants m
      union select lower(m.name), m.id from merchants m where exists (select 1 from merchant_tags mt where mt.merchant_id = m.id)
      union select lower(g.name), t.merchant_id from transaction_tags tt join tags g on g.id = tt.tag_id and g.angle = 'shop' join transactions t on t.id = tt.transaction_id
    )
    select w.said, m.id, m.key, ${RULE} from wanted w join known k on k.name = w.said join merchants m on m.id = k.id
    where exists (select 1 from transactions t where t.merchant_id = m.id and ${isPurchase}) order by m.key`, [wanted]);
  const shops = new Map(rows.map((shop): [string, Shop] => [shop.id, shop]));
  const bySaid = Map.groupBy(rows, ({ said }) => said);
  return { shops, idsOf: (said: string[]) => [...new Set(said.flatMap((name) => bySaid.get(name)?.map(({ id }) => id) ?? []))], missing: wanted.filter((name) => !bySaid.has(name)) };
}

/** Where a purchase goes, as columns. */
async function toRule(db: Db, { ids, items, categories }: Context, target: string): Promise<Rule> {
  if (target === NOT_SPENDING) return { ...NO_RULE, is_spending: false };
  if (isTransferTarget(target)) {
    const account = getTransferAccount(target);
    const [known] = account ? await db.query<{ id: string }>("select id from accounts where id = $1", [ids.toRow(account)]) : [];
    return { ...NO_RULE, is_spending: false, is_transfer: true, other_account_id: known?.id ?? null };
  }
  const id = ids.toRow(target);
  const item = items.get(id);
  if (item) return { ...NO_RULE, plan_item_id: id, category_id: item.category_id };
  if (!categories.has(id)) throw new BooksProblem("That place isn’t in the plan any more.");
  return { ...NO_RULE, category_id: id };
}

async function resolveChange(db: Db, context: Context, { groups, links, linkTransfers, names }: Change) {
  const { ids } = context;
  const { shops, idsOf, missing } = await findShops(db, [...groups.flatMap((group) => group.shops), ...names.map(({ shop }) => shop)]);
  const rules = new Map<string, Rule>();
  for (const { target } of groups) if (target !== undefined && !rules.has(target)) rules.set(target, await toRule(db, context, target));
  const isMove = (target: string) => target !== NOT_SPENDING && (isTransferTarget(target) || context.resolve(ids.toRow(target)) === NOT_SPENDING);
  const ready = groups.map(({ shops: said, purchases, target, ...group }, nth) => ({
    ...group, nth, shops: idsOf(said), own: purchases.map(ids.toRow), target, rule: target === undefined ? null : rules.get(target)!, isMove: target !== undefined && isMove(target),
  }));
  const linked = links.map((sides) => sides.map(ids.toRow));
  const own = [...new Set([...ready.flatMap((group) => group.own), ...linked.flat()])];
  const known = new Set(own.length === 0 ? [] : (await db.query<{ id: string }>(`select t.id from transactions t where t.id = any($1::uuid[]) and ${isPurchase}`, [own])).map(({ id }) => id));
  const sure = linkTransfers ? (await readUntidyMoves(db, context)).sure.map((sides) => sides.map(({ id }) => id)) : [];
  return {
    shops, missing,
    groups: ready.map((group) => ({ ...group, own: group.own.filter((id) => known.has(id)) })),
    moves: [...sure, ...linked.map((sides) => sides.filter((id) => known.has(id))).filter(({ length }) => length > 1)],
    names: names.flatMap(({ shop, name }) => idsOf([shop]).map((id): [string, string] => [shops.get(id)!.key, name])),
  };
}
type Resolved = Awaited<ReturnType<typeof resolveChange>>;

/** Whether a purchase was put elsewhere than its shop always goes: somebody chose that. */
const IS_ODD = `(m.plan_item_id is not null or m.category_id is not null or not m.is_spending)
  and not (t.kind = 'spending' and coalesce(t.plan_item_id, t.category_id) is null)
  and case when m.is_transfer then not (t.kind = 'transfer' and t.other_account_id is not distinct from m.other_account_id)
           when not m.is_spending then t.kind in ('spending', 'transfer')
           else not (t.kind = 'spending' and coalesce(t.plan_item_id, t.category_id) = coalesce(m.plan_item_id, m.category_id)) end`;

/** `$1` holds the groups. Every purchase with the groups that it's in. */
const PICKS = `
  groups as (
    select * from jsonb_to_recordset($1::jsonb) as g(
      nth int, sorts boolean, everything boolean, shops jsonb, own jsonb, kind text, plan_item_id uuid, category_id uuid, other_account_id uuid, is_move boolean)
  ),
  own as (select g.nth, o.value::uuid as id from groups g cross join jsonb_array_elements_text(g.own) o),
  -- Apart, so the purchases are gone through once instead of once for every shop
  theirs as materialized (
    select g.nth, g.sorts and not coalesce(g.everything, false) as is_careful, s.value::uuid as merchant_id
    from groups g cross join jsonb_array_elements_text(g.shops) s
  ),
  picks as (
    select t.id, g.nth, false as is_own, g.is_careful and ${IS_ODD}
             and not exists (select 1 from own o where o.nth = g.nth and o.id = t.id) as is_odd
    from theirs g join merchants m on m.id = g.merchant_id join transactions t on t.merchant_id = m.id
    where ${isPurchase}
    union all
    select id, nth, true, false from own
  )`;

const toPicks = (groups: Resolved["groups"]) => JSON.stringify(groups.map(({ nth, rule, everything, shops, own, isMove }) => ({
  nth, sorts: rule !== null, everything, shops, own, is_move: isMove,
  ...(rule && { ...rule, kind: rule.is_transfer ? "transfer" : rule.is_spending ? "spending" : "other" }),
})));

// ---------------------------------------------------------------------------
// Saying what would happen
// ---------------------------------------------------------------------------

export async function prepareChange(db: Db, spaceId: string, change: Change): Promise<Prepared> {
  await nameMerchants(db, spaceId);
  const context = await readContext(db, spaceId, [...change.groups.flatMap(({ purchases }) => purchases), ...change.links.flat()]);
  const { shops, missing, groups, moves, names } = await resolveChange(db, context, change);
  const counts = new Map((groups.length === 0 ? [] : await db.query<{ nth: number; purchases: number; kept: number; latest: string | null; sample: string | null }>(`
    with ${PICKS}
    select p.nth, (count(distinct p.id) filter (where not is_odd))::int as purchases, (select count(distinct id)::int from picks where is_odd) as kept,
           max(t.on_date) filter (where not is_odd) as latest,
           (array_agg(p.id order by t.on_date desc, t.created_at desc, p.id) filter (where not is_odd))[1] as sample
    from picks p join transactions t on t.id = p.id group by p.nth`, [toPicks(groups)])).map((row) => [row.nth, row]));
  const labels = new Map((shops.size === 0 ? [] : await db.query<{ id: string; label: string }>(
    `select distinct on (merchant_id) merchant_id as id, label from transactions where merchant_id = any($1::uuid[]) order by merchant_id, on_date, created_at, id`,
    [groups.flatMap((group) => group.shops.slice(0, 1))])).map(({ id, label }) => [id, label]));
  const lines = new Map((moves.length === 0 ? [] : await db.query<MoveLine>(
    `select id, on_date as date, label, -coalesce(base_units, units)::float8 as amount from transactions where id = any($1::uuid[]) order by on_date, created_at, id`,
    [moves.flat()])).map((line) => [line.id, line]));

  const month = [...groups.flatMap(({ nth, rule }) => (rule && counts.get(nth)?.latest) || []), ...[...lines.values()].map(({ date }) => date)].sort().at(-1)?.slice(0, 7);
  const isIn = (date: string | null | undefined) => month !== undefined && date?.startsWith(month);
  const lineOf = [...lines.values()].find(({ date }) => isIn(date))?.id;
  const samples = [...counts.values()].flatMap(({ sample }) => sample ?? []);
  const { toApp } = await readIds(db, spaceId, { rows: [...samples, ...(lineOf ? [lineOf] : [])] });
  return {
    groups: groups.map(({ nth, shops: own }) => {
      const { purchases = 0, latest = null, sample = null } = counts.get(nth) ?? {};
      return { purchases, shops: own.length, shop: labels.get(own[0]), ...(sample && isIn(latest) && { sample: toApp(sample) }) };
    }),
    kept: [...counts.values()][0]?.kept ?? 0,
    described: new Set(groups.flatMap((group) => (group.kind || group.need ? group.shops : []))).size,
    moves: { count: moves.length, examples: moves.slice(0, 12).map((sides) => sides.map((id) => lines.get(id)!)), ...(lineOf && { sample: toApp(lineOf) }) },
    tidied: names.length, month, missing,
  };
}

// ---------------------------------------------------------------------------
// Doing it
// ---------------------------------------------------------------------------

const stateOf = (prefix: string) => `jsonb_build_object(${["kind", "plan_item_id", "category_id", "other_account_id", "event_id", "sorted_by", "is_paired"]
  .map((column) => `'${column}', ${prefix}${column}`).join(", ")})`;

/**
 * Gives purchases a new state and writes down the old one, in one statement. `next` says
 * which and what: id, kind, plan_item_id, category_id, other_account_id, event_id, sorted_by.
 */
async function restate(db: Db, { spaceId, id, step }: { spaceId: string; id: string; step: number }, next: string, values: unknown[]): Promise<number> {
  const at = values.length;
  const [row] = await db.query<{ count: number }>(`
    with recursive ${next},
    before as materialized (
      select t.id, t.kind, t.plan_item_id, t.category_id, t.other_account_id, t.event_id, t.sorted_by, t.is_paired
      from transactions t where t.id in (select id from next) for update of t
    ),
    changed as materialized (
      select b.id, ${stateOf("b.")} as before, b.is_paired or (b.event_id is not null and n.event_id is null) as is_paired,
             -- "Not spending" covers pay, interest and more; keep whichever it was.
             case when n.kind = 'other' and b.kind not in ('spending', 'transfer') then b.kind else n.kind end as kind,
             n.plan_item_id, n.category_id, n.other_account_id, n.event_id, coalesce(n.sorted_by, b.sorted_by) as sorted_by
      from before b join next n on n.id = b.id
      where (case when b.kind in ('spending', 'transfer') then b.kind else 'other' end, coalesce(b.plan_item_id, b.category_id), b.other_account_id, b.event_id)
        is distinct from (n.kind, coalesce(n.plan_item_id, n.category_id), n.other_account_id, n.event_id)
    ),
    done as (
      update transactions t set kind = c.kind, plan_item_id = c.plan_item_id, category_id = c.category_id, other_account_id = c.other_account_id,
        event_id = c.event_id, sorted_by = c.sorted_by, is_paired = c.is_paired
      from changed c where t.id = c.id
    ),
    kept as (
      insert into purchase_change_rows (space_id, change_id, step, ids, before, after)
      select $${at + 1}, $${at + 2}, $${at + 3}, array_agg(id), before, after from (select id, before, ${stateOf("c.")} as after from changed c) s
      group by before, after
    )
    select count(*)::int as count from changed`, [...values, spaceId, id, step]);
  return row.count;
}

const IS_ALONE = "not exists (select 1 from transactions o where o.event_id = t.event_id and o.id <> t.id)";

/** What a side of a move is without its other side: still a transfer, by itself. */
const freeLoneSides = (db: Db, change: { spaceId: string; id: string; step: number }) => restate(db, change, `
  left_behind as (
    select distinct (s.state->>'event_id')::uuid as event_id from purchase_change_rows r cross join lateral (values (r.before), (r.after)) as s(state)
    where r.change_id = $1 and s.state->>'event_id' is not null
  ),
  next as (
    select t.id, case when t.kind in ('spending', 'transfer') then t.kind else 'other' end as kind, t.plan_item_id, t.category_id, t.other_account_id,
           null::uuid as event_id, null::text as sorted_by
    from transactions t where t.event_id in (select event_id from left_behind)
      and ${IS_ALONE}
  )`, [change.id]);

export async function claim(db: Db, revision: number): Promise<number> {
  const [updated] = await db.query<{ revision: number }>(
    "update plans set revision = revision + 1, updated_at = now() where is_current and revision = $1 returning revision", [revision]);
  if (!updated) throw new RevisionConflict();
  return updated.revision;
}

const saveRules = (db: Db, rows: { key: string; rule: Rule }[]) =>
  db.query(
    `update merchants m set plan_item_id = r.plan_item_id, category_id = r.category_id, is_spending = r.is_spending, is_transfer = r.is_transfer, other_account_id = r.other_account_id
     from jsonb_to_recordset($1::jsonb) as r(key text, plan_item_id uuid, category_id uuid, is_spending boolean, is_transfer boolean, other_account_id uuid)
     where m.key = r.key and (r.plan_item_id is null or exists (select 1 from plan_items i where i.id = r.plan_item_id))
       and (r.category_id is null or exists (select 1 from categories c where c.id = r.category_id))
       and (r.other_account_id is null or exists (select 1 from accounts a where a.id = r.other_account_id))`,
    [JSON.stringify(rows.map(({ key, rule }) => ({ key, ...rule })))]);

interface Outcome {
  revision: number;
  counts: { sorted: number; linked: number; described: number; rules: number };
  left: Left;
}

export interface ChangeRequest {
  /** Chosen by whoever asks, so asking twice does it once. */
  id: string;
  revision: number;
  change: Change;
  loaded: Loaded;
}

const KEPT = 200;

export async function carryOutChange(db: Db, spaceId: string, { id, revision, change, loaded }: ChangeRequest): Promise<Changed & Pick<Outcome, "counts" | "left">> {
  // One at a time for each person: a second try waits here and then finds the first one done
  const [plan] = await db.query<{ revision: number }>("select revision from plans where is_current for update");
  const [known] = await db.query<{ outcome: Outcome }>("select outcome from purchase_changes where id = $1", [id]);
  if (known) {
    const { outcome } = known;
    return {
      revision: plan.revision, before: plan.revision === outcome.revision ? outcome.revision - 1 : null,
      delta: await readDelta(db, spaceId, [id], loaded), counts: outcome.counts, left: outcome.left,
    };
  }
  if (plan?.revision !== revision) throw new RevisionConflict();
  // The page remembers 100 steps back, so more than twice that is of no use to anyone
  await db.query(`delete from purchase_changes where expires_at < now()
    or id in (select id from purchase_changes order by made_at desc offset ${KEPT})`);
  // One half of a move says nothing, and nobody sees it. Without them, undoing is exact.
  await db.query(`update transactions t set event_id = null where t.event_id is not null and ${IS_ALONE}`);
  await nameMerchants(db, spaceId);
  const context = await readContext(db, spaceId, [...change.groups.flatMap(({ purchases }) => purchases), ...change.links.flat()]);
  const { shops, groups, moves, names } = await resolveChange(db, context, change);
  await db.query("insert into purchase_changes (id, space_id, outcome) values ($1, $2, '{}')", [id, spaceId]);

  const sorting = groups.filter(({ rule }) => rule);
  const sorted = sorting.length === 0 ? 0 : await restate(db, { spaceId, id, step: 1 }, `${PICKS},
    -- What's said last stands, and a purchase named by itself before its shop
    chosen as (select distinct on (id) id, nth, is_own from picks where not is_odd order by id, nth desc, is_own desc),
    next as (
      select t.id, g.kind, g.plan_item_id, g.category_id, g.other_account_id, case when g.is_move then t.event_id end as event_id,
             case when c.is_own then 'person' else 'rule' end as sorted_by
      from chosen c join groups g on g.nth = c.nth join transactions t on t.id = c.id
    )`, [toPicks(sorting)]);
  const events = new Map(moves.flatMap((sides) => {
    const event = crypto.randomUUID();
    return sides.map((side) => [side, event] as const);
  }));
  const linked = events.size === 0 ? 0 : await restate(db, { spaceId, id, step: 2 }, `
    next as (
      select t.id, 'transfer' as kind, null::uuid as plan_item_id, null::uuid as category_id, case when t.kind = 'transfer' then t.other_account_id end as other_account_id,
             e.event_id, case when t.kind <> 'transfer' then 'person' end as sorted_by
      from jsonb_to_recordset($1::jsonb) as e(id uuid, event_id uuid) join transactions t on t.id = e.id
    )`, [JSON.stringify([...events].map(([side, event_id]) => ({ id: side, event_id })))]);
  if (sorted + linked > 0) await freeLoneSides(db, { spaceId, id, step: 3 });

  const words = await writeWords(db, spaceId, { shops, groups, names });
  if (sorted + linked + words.length === 0) throw new BooksProblem("That’s how it is already.");

  const outcome: Outcome = {
    revision: await claim(db, revision),
    counts: { sorted, linked: moves.length, described: words.filter(({ before, after }) => !isEqual(before.tags, after.tags)).length, rules: words.filter((word) => "key" in word && !isEqual(word.before.rule, word.after.rule)).length },
    left: await countLeft(db, context),
  };
  await db.query("update purchase_changes set outcome = $2, words = $3 where id = $1", [id, JSON.stringify(outcome), JSON.stringify(words)]);
  return { revision: outcome.revision, before: revision, delta: await readDelta(db, spaceId, [id], loaded), counts: outcome.counts, left: outcome.left };
}

/** Where shops go from now on, imports included, and what they and single purchases are. */
async function writeWords(db: Db, spaceId: string, { shops, groups, names }: Pick<Resolved, "shops" | "groups" | "names">): Promise<Words[]> {
  const keyOf = (id: string) => shops.get(id)!.key;
  const rules = new Map(groups.flatMap(({ shops: ids, rule }) => (rule ? ids.map((id) => [keyOf(id), rule] as const) : [])));
  const describing = groups.filter(({ kind, need }) => kind || need);
  const described = [...new Set([...describing.flatMap((group) => group.shops.map(keyOf)), ...names.map(([key]) => key)])];
  const known = await loadSomeTags(db, described, describing.flatMap(({ own }) => own));
  const firsts = described.length === 0 ? [] : await db.query<{ key: string; label: string; category: string | null }>(
    `select distinct on (m.key) m.key, t.label, t.source_category as category from merchants m join transactions t on t.merchant_id = m.id
     where m.key = any($1::text[]) order by m.key, t.on_date, t.created_at, t.id`, [described]);
  const first = new Map(firsts.map(({ key, label, category }) => [key, { label, category: category?.split(CATEGORY_SEPARATOR) }]));
  const said = describeAll(
    describing.map((group) => ({ ...group, keys: group.shops.map(keyOf) })), names,
    { shop: (key) => known.shops.get(key), own: (id) => known.own.get(id), first: (key) => first.get(key) });

  const words: Words[] = [];
  for (const shop of shops.values()) {
    const { key } = shop;
    const rule: Rule = { plan_item_id: shop.plan_item_id, category_id: shop.category_id, is_spending: shop.is_spending, is_transfer: shop.is_transfer, other_account_id: shop.other_account_id };
    const tags = known.shops.get(key) ?? null;
    const word = { key, before: { rule, tags }, after: { rule: rules.get(key) ?? rule, tags: said.shops.get(key) ?? tags } };
    if (!isEqual(word.before, word.after)) words.push(word);
  }
  for (const [id, tags] of said.own) {
    const before = known.own.get(id) ?? null;
    if (!isEqual(before, tags)) words.push({ id, before: { tags: before }, after: { tags } });
  }
  await saveWords(db, spaceId, words, (word) => word.after, said.angles);
  if (said.shops.size + said.own.size === 0) return words;
  // As it was kept, so that undoing can tell whether anybody changed it since
  const kept = await loadSomeTags(db, described, [...said.own.keys()]);
  return words.map((word): Words => "id" in word
    ? { ...word, after: { tags: kept.own.get(word.id) ?? null } }
    : { ...word, after: { rule: word.after.rule, tags: said.shops.has(word.key) ? kept.shops.get(word.key) ?? null : word.after.tags } });
}

async function saveWords(db: Db, spaceId: string, words: Words[], side: (word: Words) => { rule?: Rule; tags: ShopTags | OwnTags | null }, angles: { id: string; label: string }[] = []) {
  const ruled = words.flatMap((word) => ("key" in word && !isEqual(word.before.rule, word.after.rule) ? [{ key: word.key, rule: side(word).rule! }] : []));
  if (ruled.length > 0) await saveRules(db, ruled);
  const described = words.filter(({ before, after }) => !isEqual(before.tags, after.tags));
  await saveSomeTags(db, spaceId, {
    angles,
    shops: new Map(described.flatMap((word) => ("key" in word ? [[word.key, side(word).tags as ShopTags | null] as const] : []))),
    own: new Map(described.flatMap((word) => ("id" in word ? [[word.id, side(word).tags] as const] : []))),
  });
}

// ---------------------------------------------------------------------------
// Taking it back, and doing it again
// ---------------------------------------------------------------------------

export interface UndoRequest {
  /** In the order they were made. */
  changes: string[];
  isUndo: boolean;
  revision: number;
  loaded: Loaded;
}

export interface Undone extends Changed {
  /** Changed again since, here or elsewhere, so left as they are. */
  kept: number;
  /** Too long ago to know what was there before. */
  isGone: boolean;
}

/** Puts back only what still is as the change left it. Asking twice does nothing more. */
export async function undoChanges(db: Db, spaceId: string, { changes, isUndo, revision, loaded }: UndoRequest): Promise<Undone> {
  const [plan] = await db.query<{ revision: number }>("select revision from plans where is_current for update");
  const known = new Map((await db.query<{ id: string; is_undone: boolean; words: Words[] }>(
    "select id, is_undone, words from purchase_changes where id = any($1::uuid[])", [changes])).map((change) => [change.id, change]));
  const order = (isUndo ? [...changes].reverse() : changes).flatMap((id) => known.get(id) ?? []).filter(({ is_undone }) => is_undone !== isUndo);
  let kept = 0;
  for (const { id, words } of order) {
    const steps = await db.query<{ step: number; count: number }>(
      `select step, sum(cardinality(ids))::int as count from purchase_change_rows where change_id = $1 group by step order by step ${isUndo ? "desc" : "asc"}`, [id]);
    for (const { step, count } of steps) {
      const [{ done }] = await db.query<{ done: number }>(`
        with wanted as (
          select u.id, ${isUndo ? "r.after" : "r.before"} as was, ${isUndo ? "r.before" : "r.after"} as next
          from purchase_change_rows r cross join lateral unnest(r.ids) as u(id) where r.change_id = $1 and r.step = $2
        ),
        done as (
          update transactions t set kind = w.next->>'kind', plan_item_id = (w.next->>'plan_item_id')::uuid, category_id = (w.next->>'category_id')::uuid,
            other_account_id = (w.next->>'other_account_id')::uuid, event_id = (w.next->>'event_id')::uuid, sorted_by = w.next->>'sorted_by',
            is_paired = (w.next->>'is_paired')::boolean
          from wanted w where t.id = w.id and t.kind = w.was->>'kind'
            and coalesce(t.plan_item_id, t.category_id) is not distinct from coalesce(w.was->>'plan_item_id', w.was->>'category_id')::uuid
            and t.other_account_id is not distinct from (w.was->>'other_account_id')::uuid and t.event_id is not distinct from (w.was->>'event_id')::uuid
            and (w.next->>'plan_item_id' is null or exists (select 1 from plan_items i where i.id = (w.next->>'plan_item_id')::uuid))
            and (w.next->>'category_id' is null or exists (select 1 from categories c where c.id = (w.next->>'category_id')::uuid))
            and (w.next->>'other_account_id' is null or exists (select 1 from accounts a where a.id = (w.next->>'other_account_id')::uuid))
          returning 1
        )
        select count(*)::int as done from done`, [id, step]);
      kept += count - done;
    }
    kept += await flipWords(db, spaceId, words, isUndo);
    await db.query("update purchase_changes set is_undone = $2, expires_at = now() + interval '7 days' where id = $1", [id, isUndo]);
  }
  if (order.length > 0) {
    // Half of a move says nothing, when somebody has taken the other half since
    await db.query(
      `update transactions t set event_id = null where t.event_id in (
         select (s.state->>'event_id')::uuid from purchase_change_rows r cross join lateral (values (r.before), (r.after)) as s(state)
         where r.change_id = any($1::uuid[]) and s.state->>'event_id' is not null)
       and ${IS_ALONE}`, [order.map(({ id }) => id)]);
  }
  const next = order.length > 0 ? await claim(db, plan.revision) : plan.revision;
  return {
    revision: next, before: plan.revision === revision ? revision : null, kept, isGone: known.size < new Set(changes).size,
    delta: await readDelta(db, spaceId, [...known.keys()], loaded),
  };
}

/** Rules and descriptions, but only the ones that nobody has changed since. */
async function flipWords(db: Db, spaceId: string, words: Words[], isUndo: boolean): Promise<number> {
  if (words.length === 0) return 0;
  const keys = words.flatMap((word) => ("key" in word ? [word.key] : []));
  const purchases = words.flatMap((word) => ("id" in word ? [word.id] : []));
  const there = new Set((purchases.length === 0 ? [] : await db.query<{ id: string }>("select id from transactions where id = any($1::uuid[])", [purchases])).map(({ id }) => id));
  const { shops, own } = await loadSomeTags(db, keys, purchases);
  const rules = new Map((await db.query<Rule & { key: string }>(`select m.key, ${RULE} from merchants m where m.key = any($1::text[])`, [keys])).map(({ key, ...rule }) => [key, rule]));
  let kept = 0;
  const free: Words[] = [];
  for (const word of words) {
    const was = isUndo ? word.after : word.before;
    if ("id" in word) {
      if (there.has(word.id) && isEqual(own.get(word.id) ?? null, was.tags)) free.push(word);
      else kept += 1;
      continue;
    }
    // A rule and a description are two things: someone can have changed only one of them
    const { before, after } = word;
    const hasRule = isEqual(before.rule, after.rule) || isEqual(rules.get(word.key), (was as typeof before).rule);
    const hasTags = isEqual(before.tags, after.tags) || isEqual(shops.get(word.key) ?? null, was.tags);
    if (!hasRule || !hasTags) kept += 1;
    free.push({
      key: word.key,
      before: { rule: before.rule, tags: before.tags },
      after: { rule: hasRule ? after.rule : before.rule, tags: hasTags ? after.tags : before.tags },
    });
  }
  await saveWords(db, spaceId, free, (word) => (isUndo ? word.before : word.after));
  return kept;
}

// ---------------------------------------------------------------------------
// Telling the page
// ---------------------------------------------------------------------------

/** How everything these changes touched stands now, as far as the page has it. */
async function readDelta(db: Db, spaceId: string, changes: string[], loaded: Loaded): Promise<PurchaseDelta> {
  const context = await readContext(db, spaceId, loaded.ids);
  const words = (await db.query<{ words: Words[] }>("select words from purchase_changes where id = any($1::uuid[])", [changes])).flatMap((change) => change.words);
  const rows = await db.query<{ ids: string[]; target: string | null; kind: string; other: string | null; link: string | null }>(`
    select array_agg(t.id) as ids, t.kind, coalesce(t.plan_item_id, t.category_id) as target, t.other_account_id as other, t.event_id as link
    from transactions t where t.id in (select unnest(ids) from purchase_change_rows where change_id = any($1::uuid[]))
      and ($2 or to_char(t.on_date, 'YYYY-MM') = any($3::text[]) or t.id = any($4::uuid[]))
    group by 2, 3, 4, 5`, [changes, loaded.months.includes("all"), loaded.months, loaded.ids.map(context.ids.toRow)]);
  const keys = words.flatMap((word) => ("key" in word ? [word.key] : []));
  const rules = keys.length === 0 ? [] : await db.query<Rule & { key: string }>(`select m.key, ${RULE} from merchants m where m.key = any($1::text[])`, [keys]);
  const isDescribed = words.some(({ before, after }) => !isEqual(before.tags, after.tags));
  const purchases = words.flatMap((word) => ("id" in word ? [word.id] : []));
  const tags = isDescribed ? await loadSomeTags(db, keys, purchases) : null;
  const angles = isDescribed ? await loadAngles(db) : [];

  const { toApp } = await readIds(db, spaceId, { rows: [...rows.flatMap(({ ids }) => ids), ...purchases] });
  const names: PurchaseDelta["names"] = {};
  const toTarget = (kind: string, target: string | null, other: string | null) => {
    if (kind === "transfer") return other ? transferWith(toApp(other)) : TRANSFER;
    if (kind !== "spending") return NOT_SPENDING;
    if (target && context.names[target]) names[toApp(target)] = context.names[target];
    return target && toApp(target);
  };
  return {
    rows: rows.map(({ ids, kind, target, other, link }) => ({ ids: ids.map(toApp), target: toTarget(kind, target, other), link })),
    rules: Object.fromEntries(rules.map(({ key, plan_item_id, category_id, is_spending, is_transfer, other_account_id }) =>
      [key, toTarget(is_transfer ? "transfer" : is_spending ? "spending" : "other", plan_item_id ?? category_id, other_account_id)])),
    names,
    ...(tags && {
      tags: {
        angles, shops: Object.fromEntries(keys.map((key) => [key, tags.shops.get(key) ?? null])),
        own: Object.fromEntries(purchases.map((id) => [toApp(id), tags.own.get(id) ?? null])),
      },
    }),
  };
}
