import type { Db } from "@/backend/db";
import { isPurchase, listDebts, listPlaces, nameMerchants, readContext, STEP, type Context } from "@/backend/purchases/context";
import { readIds } from "@/backend/plan-store";
import type { BookQuery, Findings, FoundMoves, Question } from "@/lib/assistant/books";
import { findMoves, getPlanned, getSpan, minds, NOT_DESCRIBED, NOT_KNOWN, TOO_SHORT, toWords, usualShow, WAITING, type Answer, type PurchaseSummary, type Row } from "@/lib/assistant/look";
import { findUntidyMoves, type Untidy } from "@/lib/assistant/moves";
import { getSubtreeCategoryIds } from "@/lib/budget-plan";
import { CATEGORY_SEPARATOR, NOT_SPENDING, TRANSFER, type SpendingLog, type Transaction } from "@/lib/spending";
import { getUsualMonth } from "@/lib/usual-month";

/**
 * Answers about purchases, worked out by the database. `findAnswer` in `lib/assistant/look.ts`
 * says what each one means and does the same with a list in memory: change them together,
 * tests hold them against each other. Nothing the model writes becomes SQL, only values.
 */

/** Collects values, and says what each is called in the SQL. */
class Values {
  readonly list: unknown[] = [];
  add(value: unknown, type: string): string {
    this.list.push(type === "jsonb" ? JSON.stringify(value) : value);
    return `$${this.list.length}::${type}`;
  }
}

const TRIMMED = "btrim(t.label, E' \\t\\n\\r')";
/** Of a purchase: a place in the plan, a move, left out or waiting. */
const STATE = `case t.kind when 'spending' then coalesce(p.state, 'waiting') when 'transfer' then 'move' else 'out' end`;
const PLACED = "left join places p on t.kind = 'spending' and p.target = coalesce(t.plan_item_id, t.category_id)";

const placesIn = (context: Context, values: Values) =>
  `places as materialized (select * from jsonb_to_recordset(${values.add(listPlaces(context), "jsonb")}) as p(
     target uuid, state text, item uuid, category uuid, name text, top text, kind text, need text))`;

/** What was said about shops and about single purchases. */
const SAID = `
  paths as (
    select id, name as path from tags where angle = 'what' and parent_id is null
    union all
    select g.id, p.path || '${STEP}' || g.name from tags g join paths p on g.parent_id = p.id where g.angle = 'what'
  ),
  shop_words as materialized (
    select m.id as merchant_id, m.name, max(p.path) as path, max(g.name) filter (where g.angle = 'need') as need
    from merchant_tags mt join merchants m on m.id = mt.merchant_id join tags g on g.id = mt.tag_id left join paths p on p.id = g.id
    group by m.id, m.name having max(p.path) is not null
  ),
  own_words as materialized (
    select tt.transaction_id, max(p.path) as path, max(g.name) filter (where g.angle = 'need') as need, max(g.name) filter (where g.angle = 'shop') as shop
    from transaction_tags tt join tags g on g.id = tt.tag_id left join paths p on p.id = g.id
    group by tt.transaction_id
  )`;

/**
 * Payments to a planned debt, by the line the money left on. What was charged to the debt is
 * paid first, and only the rest counts, so what's owed never goes below nothing: that is a
 * running total held up at its lowest point so far, and the rest is how far it was held up.
 */
function paymentsIn(context: Context, values: Values): string {
  const debts = listDebts(context);
  if (debts.length === 0) return "payments as (select null::uuid as id, null::uuid as item, null::numeric as amount where false)";
  return `
  debts as (
    select distinct on (ac.id) ac.id, d.item
    from accounts ac join jsonb_to_recordset(${values.add(debts, "jsonb")}) as d(item uuid, name text, nth int)
      on d.item = ac.id or (lower(btrim(ac.name)) = d.name and exists (select 1 from transactions t where t.account_id = ac.id))
    where ac.kind <> 'untracked' order by ac.id, (d.item = ac.id) desc, d.nth desc
  ),
  arrivals as (
    select distinct on (t.event_id) t.event_id, t.account_id
    from transactions t join accounts ac on ac.id = t.account_id and ac.kind <> 'untracked'
    where t.event_id is not null and coalesce(t.base_units, t.units) > 0 and ${isPurchase}
    order by t.event_id, t.on_date desc, t.created_at desc, t.id desc
  ),
  around as (
    select t.id, t.on_date, t.created_at, round(-coalesce(t.base_units, t.units) * 100) as cents, ${STATE} as state,
           coalesce(t.other_account_id, ar.account_id) as goes_to, own.item as own, other.item as other
    from transactions t ${PLACED}
      left join arrivals ar on ar.event_id = t.event_id
      left join debts own on own.id = t.account_id
      left join debts other on other.id = coalesce(t.other_account_id, ar.account_id)
    where (own.id is not null or other.id is not null) and ${isPurchase}
  ),
  steps as (
    select id, on_date, created_at, true as is_own, own as debt, cents as change, false as is_payment from around
      where own is not null and state <> 'out' and (state <> 'move' or (cents > 0 and goes_to is not null))
    union all
    select id, on_date, created_at, own is not null, other, -cents, true from around
      where state = 'move' and cents > 0 and other is not null and other is distinct from own
  ),
  running as (
    select *, sum(change) over (partition by debt order by on_date, is_own desc, created_at, id, is_payment) as total from steps
  ),
  lowest as (
    select *, least(0, min(total) over (partition by debt order by on_date, is_own desc, created_at, id, is_payment)) as low from running
  ),
  held as (
    select *, coalesce(lag(low) over (partition by debt order by on_date, is_own desc, created_at, id, is_payment), 0) - low as rest from lowest
  ),
  payments as materialized (select id, debt as item, rest / 100 as amount from held where is_payment and rest > 0)`;
}

/** Every purchase a question could be about, with all that can be asked of it. */
function linesIn(values: Values, { from, to }: Pick<BookQuery, "from" | "to">): string {
  const days = [from && `t.on_date >= ${values.add(from, "date")}`, to && `t.on_date <= ${values.add(to, "date")}`].filter(Boolean).map((test) => ` and ${test}`).join("");
  return `
  lines as (
    select t.id, t.on_date, t.created_at, t.label, t.note, t.source_category, t.merchant_id,
           coalesce(pay.amount, -coalesce(t.base_units, t.units)) as amount,
           case when pay.id is not null then 'place' else ${STATE} end as state,
           coalesce(debt.item, p.item) as item, coalesce(debt.category, p.category) as category,
           coalesce(debt.name, p.name) as place, coalesce(debt.top, p.top) as top,
           coalesce(own.shop, shop.name, ${TRIMMED}) as shop,
           own.path is not null or shop.path is not null as is_described,
           coalesce(own.path, shop.path, debt.kind, p.kind, replace(t.source_category, '${CATEGORY_SEPARATOR}', '${STEP}'), '${NOT_DESCRIBED}') as kind,
           coalesce(own.need, shop.need, debt.need, p.need, '${NOT_KNOWN}') as need
    from transactions t ${PLACED}
      left join payments pay on pay.id = t.id
      left join places debt on debt.target = pay.item
      left join shop_words shop on shop.merchant_id = t.merchant_id
      left join own_words own on own.transaction_id = t.id
    where ${isPurchase}${days}
  )`;
}

/** The first two steps of a kind, or only the first. */
const kindTo = (depth: 1 | 2) => depth === 1 ? `split_part(kind, '${STEP}', 1)`
  : `concat_ws('${CATEGORY_SEPARATOR}', split_part(kind, '${STEP}', 1), nullif(split_part(kind, '${STEP}', 2), ''))`;
const GROUPS: Record<Exclude<Answer["group"], "none">, string> = {
  month: "to_char(on_date, 'YYYY-MM')", shop: "shop", need: "need", kind: kindTo(1), detail: kindTo(2),
  place: `case when state = 'waiting' then '${WAITING}' else place end`, category: `case when state = 'waiting' then '${WAITING}' else top end`,
};

interface Found {
  count: number;
  total: number;
  left_out: number;
  unclear: number;
  rows: {
    id: string; name: string; total: number; count: number; on_date: string; state: string; place: string | null; note: string | null;
    kind: string; is_described: boolean; source_category: string | null; label: string;
  }[] | null;
  days: { date: string; amount: number }[] | null;
  groups: number;
}

const PLAIN = "replace(replace(lower(%), '''', ''), '’', '')";

async function answer(db: Db, context: Context, query: BookQuery, about: About, today: string): Promise<Answer | { problem: string }> {
  const { plan, ids } = context;
  const { group = "none", show = usualShow(group), skip = 0 } = query;
  const words = toWords(query.text);
  const values = new Values();
  const sources = [placesIn(context, values), SAID.trim(), paymentsIn(context, values), linesIn(values, query)];
  const looked = [
    query.least !== undefined && `amount >= ${values.add(query.least, "numeric")}`,
    query.most !== undefined && `amount <= ${values.add(query.most, "numeric")}`,
    query.waiting && "state = 'waiting'",
    query.undescribed && "not is_described",
  ].filter(Boolean);
  const known = `concat_ws(' ', label, shop, source_category, note, replace(kind, '${STEP}', ' '), case when state = 'place' then place end)`;
  const matched = [
    query.need && `need = ${values.add(query.need, "text")}`,
    query.in && "item" in query.in && `(state = 'place' and item = ${values.add(ids.toRow(query.in.item), "uuid")})`,
    query.in && "category" in query.in && `(state = 'place' and category = any(${values.add(getSubtreeCategoryIds(plan.categories, ids.toRow(query.in.category)), "uuid[]")}))`,
    ...words.map((word) => `strpos(${PLAIN.replace("%", known)}, ${values.add(word, "text")}) > 0`),
  ].filter(Boolean);

  const page = `limit ${values.add(show, "int")} offset ${values.add(skip, "int")}`;
  const FIELDS = "on_date, state, place, note, kind, is_described, source_category, label";
  const grouped = group === "none" ? "" : `,
  grouped as (
    select ${GROUPS[group]} as name, sum(amount) as total, count(*)::int as count, (array_agg(id order by on_date, created_at, id))[1] as first_id
    from counted group by 1
  ),
  shown as (select * from grouped order by ${group === "month" ? "name desc" : "round(total, 2) desc, name"} ${page})`;
  const rows = group === "none"
    ? `select id, shop as name, amount::float8 as total, 1 as count, ${FIELDS} from counted order by amount desc, on_date desc, created_at, id ${page}`
    : `select g.first_id as id, g.name, g.total::float8 as total, g.count, ${FIELDS} from shown g join counted c on c.id = g.first_id
       order by ${group === "month" ? "g.name" : "round(g.total, 2) desc, g.name"}`;
  const wantsDays = query.present?.as === "usual month";
  const [found] = await db.query<Found>(`
    with recursive ${sources.join(",")},
    looked as materialized (select * from lines${looked.length > 0 ? ` where ${looked.join(" and ")}` : ""}),
    matched as materialized (select * from looked${matched.length > 0 ? ` where ${matched.join(" and ")}` : ""}),
    counted as (select * from matched where state in ('place', 'waiting'))${grouped}
    select (select count(*)::int from counted) as count, (select coalesce(sum(amount), 0)::float8 from counted) as total,
           (select count(*)::int from matched where state not in ('place', 'waiting')) as left_out,
           ${minds(query, words) ? "(select count(distinct merchant_id)::int from looked where state in ('place', 'waiting') and not is_described)" : "0"} as unclear,
           ${group === "none" ? "0" : "(select count(*)::int from grouped)"} as groups,
           (select json_agg(r) from (${rows}) r) as rows,
           ${wantsDays ? "(select json_agg(d) from (select on_date as date, sum(amount)::float8 as amount from counted group by 1) d)" : "null"} as days`, values.list);

  const { from, to, months } = getSpan(query, about.first ?? today, about.last ?? today, today);
  const result: Answer = {
    group, count: found.count, total: round(found.total), perMonth: round(found.total / months), months: Math.round(months * 10) / 10,
    from, to, leftOut: found.left_out, rows: [], notShown: Math.max(0, (group === "none" ? found.count : found.groups) - skip - show),
    ...(query.present && { title: query.present.title }), ...(found.unclear > 0 && { undescribed: found.unclear }),
  };
  if (wantsDays) {
    const usual = getUsualMonth(found.days ?? [], about.first ?? today, today);
    if (!usual) return { problem: TOO_SHORT };
    result.usual = usual;
  }
  const planned = group === "category" || group === "place" ? getPlanned(plan, group) : null;
  const placeOf = ({ state, place }: { state: string; place: string | null }) => (state === "waiting" ? WAITING : place ?? WAITING);
  result.rows = (found.rows ?? []).map((row): Row => {
    if (group === "none") {
      return {
        id: row.id, name: row.name, total: round(row.total), count: 1, perMonth: 0,
        detail: [row.on_date, placeOf(row), row.note?.slice(0, 60)].filter(Boolean).join(", "),
      };
    }
    const line: Row = { name: row.name, total: round(row.total), count: row.count, perMonth: round(row.total / months) };
    const budgeted = planned?.get(row.name);
    if (budgeted) line.planned = round(budgeted);
    if (group !== "shop") return line;
    const label = row.label.trim();
    return {
      ...line, id: row.name.toLowerCase(),
      detail: [
        row.state === "waiting" ? "waiting" : `in ${placeOf(row)}`,
        row.is_described ? `kind ${row.kind.replaceAll(STEP, CATEGORY_SEPARATOR)}` : row.source_category && `imported as ${row.source_category}`,
        label !== row.name && !row.is_described && `bank says ${label.slice(0, 40)}`,
      ].filter(Boolean).join(", "),
    };
  });
  return result;
}

const round = (value: number) => Math.round(value * 100) / 100;

interface About {
  count: number;
  first: string | null;
  last: string | null;
}

const readAbout = async (db: Db) =>
  (await db.query<About>(`select count(*)::int as count, min(t.on_date) as first, max(t.on_date) as last from transactions t where ${isPurchase}`))[0];

/** Several questions at once, all about the same moment. */
export async function look(db: Db, spaceId: string, { queries, transfers, today }: Question): Promise<Findings> {
  await nameMerchants(db, spaceId);
  const context = await readContext(db, spaceId);
  const about = await readAbout(db);
  if (about.count === 0) return { total: 0, answers: [] };
  const answers: Findings["answers"] = [];
  for (const query of queries) answers.push(await answer(db, context, query, about, today));
  const moves = transfers ? await lookForMoves(db, context) : undefined;

  // The app knows these by the ids that it gave them
  const rows = [
    ...answers.flatMap((one) => ("rows" in one && one.group === "none" ? one.rows : [])),
    ...(moves ? [...moves.sure.examples.flat(), ...moves.unsure.flatMap(({ line, others }) => [line, ...others])] : []),
  ];
  if (rows.length > 0) {
    const names = await readIds(db, spaceId, { rows: rows.map(({ id }) => id!) });
    for (const row of rows) row.id = names.toApp(row.id!);
  }
  return { total: about.count, answers, ...(moves && { moves }) };
}

/** What the assistant is told about purchases before it asks anything. */
export async function summarizePurchases(db: Db, spaceId: string): Promise<PurchaseSummary> {
  await nameMerchants(db, spaceId);
  const context = await readContext(db, spaceId);
  const values = new Values();
  const [row] = await db.query<PurchaseSummary>(`
    with recursive ${placesIn(context, values)}, ${SAID.trim()},
    lines as materialized (
      select t.on_date, ${STATE} as state, t.merchant_id, w.merchant_id is not null as is_described
      from transactions t ${PLACED} left join shop_words w on w.merchant_id = t.merchant_id where ${isPurchase}
    )
    select count(*)::int as count, coalesce(min(on_date)::text, '') as first, coalesce(max(on_date)::text, '') as last,
           (count(*) filter (where state = 'waiting'))::int as waiting,
           (count(distinct merchant_id) filter (where state in ('place', 'waiting')))::int as shops,
           (count(distinct merchant_id) filter (where state in ('place', 'waiting') and is_described))::int as described,
           (select coalesce(json_agg(replace(path, '${STEP}', '${CATEGORY_SEPARATOR}')), '[]')
            from (select path from shop_words group by path order by count(*) desc, path limit 40) k) as kinds
    from lines`, values.list);
  return row;
}

/** What still needs someone's attention. */
export async function countLeft(db: Db, context: Context) {
  const values = new Values();
  const [row] = await db.query<{ purchases: number; shops: number; withoutKind: number }>(`
    with recursive ${placesIn(context, values)}, ${SAID.trim()},
    lines as materialized (
      select ${STATE} as state, t.merchant_id, w.merchant_id is not null as is_described
      from transactions t ${PLACED} left join shop_words w on w.merchant_id = t.merchant_id where ${isPurchase}
    )
    select (count(*) filter (where state = 'waiting'))::int as purchases,
           (count(distinct merchant_id) filter (where state = 'waiting'))::int as shops,
           (count(distinct merchant_id) filter (where state in ('place', 'waiting') and not is_described))::int as "withoutKind"
    from lines`, values.list);
  return row;
}

/**
 * Only the lines that can be part of a move: ones with an opposite amount within days, and
 * ones that say they're a move. `findUntidyMoves` then decides, as it does in the browser.
 */
async function readCandidates(db: Db, { names }: Context): Promise<{ log: SpendingLog; linked: number }> {
  const rows = await db.query<{ id: string; date: string; label: string; amount: number; kind: string; target: string | null; account: string | null }>(`
    with moves as materialized (select event_id from transactions where event_id is not null group by 1 having count(*) > 1),
    lines as materialized (
      select t.id, t.on_date, t.created_at, t.label, -coalesce(t.base_units, t.units) as amount, round(-coalesce(t.base_units, t.units), 2) as rounded, t.kind, coalesce(t.plan_item_id, t.category_id) as target,
             case when ac.kind <> 'untracked' then t.account_id end as account
      from transactions t join accounts ac on ac.id = t.account_id left join moves m on m.event_id = t.event_id
      where m.event_id is null and ${isPurchase}
    ),
    opposite as (
      select l.id, o.id as other from lines l join lines o on o.rounded = -l.rounded and o.on_date between l.on_date - 10 and l.on_date + 10 where l.rounded > 0
    ),
    fitting as (select id from opposite union select other from opposite)
    select l.id, l.on_date as date, l.label, l.amount::float8 as amount, l.kind, l.target, l.account from lines l left join fitting f on f.id = l.id
    where f.id is not null or l.kind = 'transfer' or l.label ~* '(transf|tfr|trsf|xfer|virement|interac|payment|paiement|pymt|pmt)'
    order by l.on_date, l.created_at, l.id`);
  const accounts = await db.query<{ id: string; name: string }>("select id, name from accounts where kind <> 'untracked'");
  const [{ linked }] = await db.query<{ linked: number }>(
    "select coalesce(sum(n), 0)::int as linked from (select count(*) as n from transactions where event_id is not null group by event_id having count(*) > 1) e");
  return {
    linked,
    log: {
      rules: {}, names, accounts: Object.fromEntries(accounts.map(({ id, name }) => [id, name])),
      transactions: rows.map(({ id, date, label, amount, kind, target, account }): Transaction => {
        const sorted = kind === "spending" ? target : kind === "transfer" ? TRANSFER : NOT_SPENDING;
        return { id, date, label, amount: amount || 0, ...(sorted && { target: sorted }), ...(account && { account }) };
      }),
    },
  };
}

export async function readUntidyMoves(db: Db, context: Context): Promise<Untidy> {
  return findUntidyMoves(context.plan, (await readCandidates(db, context)).log);
}

async function lookForMoves(db: Db, context: Context): Promise<FoundMoves> {
  const { log, linked } = await readCandidates(db, context);
  const shops = await db.query<{ key: string; name: string }>(
    `select m.key, m.name from merchants m where exists (select 1 from merchant_tags mt join tags g on g.id = mt.tag_id where mt.merchant_id = m.id and g.angle = 'what')`);
  const tags = { angles: [], own: {}, shops: Object.fromEntries(shops.map(({ key, name }) => [key, { name, path: [], tags: {}, unsure: false }])) };
  return { ...findMoves(context.plan, { ...log, tags }), linked };
}
