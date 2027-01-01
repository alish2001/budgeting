import { insertRows, type Database, type Db } from "@/backend/db";
import { assetKey, type ImportBatch } from "@/backend/imports/batch";
import {
  isClosed, LUNCH_MONEY, NO_ACCOUNT, readCategories, readLunchMoneyData, type LunchMoneyData,
} from "@/backend/imports/lunch-money";
import { findBatchAssets, saveRecords, storeBatch, type ImportCounts, type Stored } from "@/backend/imports/write";
import { loadState, readIds, saveState } from "@/backend/plan-store";
import { refreshEstimates } from "@/backend/prices/estimates";
import { followCategories } from "@/lib/follow-categories";
import { accountLabel } from "@/lib/lunch-money";
import { pairTransfers, type Side } from "@/lib/transfers";
import { CATEGORY_SEPARATOR, categoryKey, chooseImportedTarget, findTwins, getTransferAccount, isTransferTarget, merchantKey, NOT_SPENDING } from "@/lib/spending";

type Json = Record<string, unknown>;

/** How many purchases can't all have disappeared at once without something being wrong. */
const TOO_MANY_TO_LOSE = 20;

/**
 * Makes what is here match what Lunch Money says now: what's new, corrected, renamed or
 * deleted there. Anything added only here is left alone, and so is what was removed here.
 * All of it happens or none of it does.
 */
export async function syncLunchMoney(database: Database, userId: string, data: LunchMoneyData, today: string,
  /** The connection it was read for. Nothing is stored if that has gone or was paused since. */
  readFor?: string,
): Promise<ImportCounts> {
  const batch = readLunchMoneyData(data, today);
  const assets = await findBatchAssets(database, batch);
  await saveQuotes(database, assets, batch, today);

  return database.asUser(userId, async (db, spaceId) => {
    if (readFor) {
      const [still] = await db.query("select 1 from connections where id = $1 and not is_paused for update", [readFor]);
      if (!still) return { accounts: 0, added: 0, updated: 0, duplicates: 0, removed: 0 };
    }
    const [connection] = await db.query<{ id: string }>(
      `insert into connections (space_id, source) values ($1, $2)
       on conflict (space_id, source, external_id) do update set source = excluded.source returning id`, [spaceId, LUNCH_MONEY]);
    // Two tabs can ask at once. The second waits here, then finds nothing left to do.
    await db.query("select 1 from connections where id = $1 for update", [connection.id]);
    await refuseToLoseEverything(db, connection.id, batch);

    const leftOut = await followAccounts(db, spaceId, connection.id, batch, today);
    const transactions = batch.transactions.map((row) => (leftOut.has(row.account) ? { ...row, account: NO_ACCOUNT } : row));
    const accounts = transactions.some(({ account }) => account === NO_ACCOUNT) && !batch.accounts.some(({ id }) => id === NO_ACCOUNT)
      ? [...batch.accounts, { id: NO_ACCOUNT, name: "Not in an account", kind: "untracked" as const }]
      : batch.accounts;

    await followCategoryChanges(db, spaceId, connection.id, data.categories, today);
    await linkTwins(db, spaceId, connection.id, transactions);
    const stored = await storeBatch(db, spaceId, assets, { ...batch, accounts, transactions });
    await emptyOtherHoldings(db, spaceId, connection.id, assets, batch, today);
    await sortIntoPlan(db, spaceId, batch, stored);
    await linkSides(db);
    await refreshEstimates(db, today);
    await db.query("update connections set problem = null where id = $1", [connection.id]);
    const { accounts: count, added, updated, duplicates, removed } = stored;
    return { accounts: count, added, updated, duplicates, removed };
  });
}

/** An empty answer is more likely a fault than someone deleting years of purchases. */
async function refuseToLoseEverything(db: Db, connectionId: string, batch: ImportBatch) {
  const range = batch.complete;
  if (!range || batch.transactions.some(({ on }) => on >= range.since && on <= range.until)) return;
  const [{ count }] = await db.query<{ count: number }>(
    `select count(*)::int as count from source_records r join transactions t on t.id = r.transaction_id
     where r.connection_id = $1 and t.on_date between $2 and $3`, [connectionId, range.since, range.until]);
  if (count >= TOO_MANY_TO_LOSE) throw new Error("Lunch Money returned no purchases at all");
}

/**
 * What a coin or a foreign currency is worth, from the only one who says so here. Kept as
 * an estimate, so a real market price always wins.
 */
async function saveQuotes(database: Database, assets: Map<string, string>, { quotes = [] }: ImportBatch, today: string) {
  if (quotes.length === 0) return;
  await database.asSystem(async (db) => {
    const [cad] = await db.query<{ price: number }>(
      `select p.price::float8 as price from prices p join assets a on a.id = p.asset_id
       where a.kind = 'currency' and a.symbol = 'CAD' and p.on_date <= $1 order by p.on_date desc limit 1`, [today]);
    if (!cad) return;
    await insertRows(db, "prices", { asset_id: "uuid", on_date: "date", price: "numeric", source: "text", is_estimate: "boolean" },
      quotes.filter(({ asset }) => asset.symbol !== "USD").map(({ asset, value }) => ({
        asset_id: assets.get(assetKey(asset)), on_date: today, price: value * cad.price, source: LUNCH_MONEY, is_estimate: true,
      })),
      `on conflict (asset_id, on_date) do update set price = excluded.price where prices.is_estimate`);
  });
}

/** Tells every open copy of the app that what it read is out of date. */
export const moveOn = (db: Db) => db.query("update plans set revision = revision + 1 where is_current");

const DEBTS = new Set(["credit_card", "line_of_credit", "loan", "mortgage"]);
const isDebt = (kind: string) => DEBTS.has(kind);

/** Names, closings and deletions. Returns the accounts the person left out. */
async function followAccounts(db: Db, spaceId: string, connectionId: string, batch: ImportBatch, today: string) {
  const records = await db.query<{ external_id: string; account_id: string | null; payload: Json | null; name: string | null; kind: string | null }>(
    `select r.external_id, r.account_id, r.payload, a.name, a.kind from source_records r left join accounts a on a.id = r.account_id
     where r.connection_id = $1 and r.kind = 'account'`, [connectionId]);
  const known = new Map(records.map((record) => [record.external_id, record]));
  const listed = new Map(batch.accounts.map((account) => [account.id, account]));
  const missing = records.filter((record) => record.account_id && record.external_id !== NO_ACCOUNT && !listed.has(record.external_id));

  // A deleted account's history comes back under a new id. It is still the same account.
  for (const { id, name } of batch.accounts) {
    if (!id.startsWith("deleted:") || known.has(id)) continue;
    const same = missing.find((record) => record.name === name || (record.payload && accountLabel(record.payload) === name));
    if (same) await saveRecords(db, spaceId, connectionId, "account", [{ external_id: id, account_id: same.account_id }]);
  }
  let changes = 0;
  const change = async (sql: string, values: unknown[]) => {
    changes += (await db.query(`${sql} returning id`, values)).length;
  };
  // What a debt cost each month may still be paid, so only an empty payment goes with it.
  const unlinkDebt = (id: string | null) =>
    db.query("update plan_items set account_id = null, is_archived = is_archived or monthly_amount = 0 where account_id = $1", [id]);
  const close = async (id: string | null, on: string) => {
    await change("update accounts set closed_on = $2 where id = $1 and closed_on is null", [id, on]);
    await unlinkDebt(id);
  };
  for (const { account_id } of missing) await close(account_id, today);

  for (const account of batch.accounts) {
    const record = known.get(account.id);
    if (!record?.account_id) continue;
    const before = record.payload;
    // Renamed there, and not here.
    if (before && record.name === accountLabel(before) && record.name !== account.name) {
      await change("update accounts set name = $2 where id = $1", [record.account_id, account.name]);
      await db.query("update plan_items set label = $2 where account_id = $1 and label = $3", [record.account_id, account.name, record.name]);
    }
    if (account.closedOn) await close(record.account_id, account.closedOn);
    else if (before && isClosed(before)) await change("update accounts set closed_on = null where id = $1", [record.account_id]);
    // An overpaid card was imported as money and an overdrawn account as a debt, which
    // only held that day.
    if (record.kind && isDebt(record.kind) !== isDebt(account.kind)) {
      await change("update accounts set kind = $2 where id = $1", [record.account_id, account.kind]);
      if (!isDebt(account.kind)) await unlinkDebt(record.account_id);
    }
  }
  if (changes > 0) await moveOn(db);
  return new Set(records.flatMap((record) => (record.account_id ? [] : [record.external_id])));
}

/** Renames, moves and new categories, in the plan and on what's already sorted by them. */
async function followCategoryChanges(db: Db, spaceId: string, connectionId: string, categories: Json[], today: string) {
  const rows = await db.query<{ payload: Json }>(
    "select payload from source_records where connection_id = $1 and kind = 'category'", [connectionId]);
  const before = readCategories(rows.map(({ payload }) => payload));
  const after = readCategories(categories);
  await saveRecords(db, spaceId, connectionId, "category", categories.map((raw) => ({ external_id: String(raw.id), payload: raw })));
  await db.query("delete from source_records where connection_id = $1 and kind = 'category' and not external_id = any($2::text[])",
    [connectionId, categories.map(({ id }) => String(id))]);
  if (before.size === 0) return;

  const nameOf = (path: string[]) => path.join(CATEGORY_SEPARATOR);
  const both = [...after].flatMap(([id, now]) => {
    const old = before.get(id);
    return old ? [{ old, now }] : [];
  });
  const renamed = both.filter(({ old, now }) => nameOf(old.path) !== nameOf(now.path));
  const isAdded = [...after.keys()].some((id) => !before.has(id));
  if (renamed.length > 0) {
    // All at once, so two that swap names don't end up as one.
    await db.query(
      `update transactions t set source_category = n.now from jsonb_to_recordset($1::jsonb) as n(old text, now text)
       where t.source_category = n.old and exists (select 1 from source_records r where r.connection_id = $2 and r.transaction_id = t.id)`,
      [JSON.stringify(renamed.map(({ old, now }) => ({ old: nameOf(old.path), now: nameOf(now.path) }))), connectionId]);
  }
  // Turned into a transfer, or back: sort its purchases again.
  const turned = both.filter(({ old, now }) => old.kind !== now.kind).map(({ now }) => nameOf(now.path));
  if (turned.length > 0) {
    await db.query(
      `with again as (
         update transactions t set source_category = null, plan_item_id = null, category_id = null
         where t.source_category = any($1::text[]) and exists (select 1 from source_records r where r.connection_id = $2 and r.transaction_id = t.id)
         returning id
       )
       update source_records set payload = null where connection_id = $2 and transaction_id in (select id from again)`, [turned, connectionId]);
    // Where they went was decided for what the category used to be.
    await db.query(
      `update merchants set category_id = null, plan_item_id = null, is_spending = true, is_transfer = false, other_account_id = null
       where key = any($1::text[])`, [turned.map(categoryKey)]);
  }
  if (renamed.length === 0 && !isAdded) return;
  const state = await loadState(db, spaceId);
  if (!state) return;
  const next = followCategories({ plan: state.currentPlan, log: state.spending }, before, after);
  if (next.plan === state.currentPlan && next.log === state.spending) return;
  await saveState(db, spaceId, { currentPlan: next.plan, spending: next.log }, { revision: state.revision, today });
}

/** A purchase that was typed in or came from a bank file is the same one, not a second. */
async function linkTwins(db: Db, spaceId: string, connectionId: string, transactions: ImportBatch["transactions"]) {
  const known = new Set((await db.query<{ external_id: string }>(
    "select external_id from source_records where connection_id = $1 and kind = 'transaction' and external_id = any($2::text[])", [connectionId, transactions.map(row => row.id)])).map(({ external_id }) => external_id));
  // Nobody was asked which account is which. Only one that a bank feeds too says where its purchases are.
  const twins = await findElsewhere(db, connectionId, transactions.filter(({ id }) => !known.has(id)), ({ isShared }) => isShared);
  await saveRecords(db, spaceId, connectionId, "transaction", twins.map(({ row, other }) => ({ external_id: row.id, transaction_id: other.id })));
}

export interface Elsewhere {
  id: string;
  date: string;
  label: string;
  amount: number;
  account: string;
  /** A source looks after the account it's in. */
  is_fed: boolean;
  /** A source brought it, rather than a person or a bank file. */
  is_sourced: boolean;
}

/**
 * Purchases that are here already from somewhere else. Where `isKnownPlace` says an account
 * is surely the right one, the same amount in another account that has a source of its own
 * is another purchase.
 */
export async function findElsewhere(
  db: Db, connectionId: string, fresh: ImportBatch["transactions"], isKnownPlace: (place: { isShared: boolean }) => boolean,
): Promise<{ row: ImportBatch["transactions"][number]; other: Elsewhere }[]> {
  if (fresh.length === 0) return [];
  const others = await db.query<Elsewhere>(
    `with fed as (select distinct account_id from source_records where kind = 'account' and account_id is not null)
     select t.id, t.on_date as date, t.label, -coalesce(t.base_units, t.units)::float8 as amount, t.account_id as account,
            ac.kind <> 'untracked' and t.account_id in (select account_id from fed) as is_fed,
            exists (select 1 from source_records r where r.space_id = t.space_id and r.transaction_id = t.id) as is_sourced
     from transactions t join assets a on a.id = t.asset_id join accounts ac on ac.id = t.account_id
     where a.kind = 'currency' and t.kind not in ('trade', 'opening')
       and not exists (select 1 from source_records r where r.connection_id = $1 and r.transaction_id = t.id)`, [connectionId]);
  if (others.length === 0) return [];
  const places = new Map((await db.query<{ external_id: string; account_id: string; is_shared: boolean }>(
    `select r.external_id, r.account_id, exists (select 1 from source_records o where o.space_id = r.space_id and o.account_id = r.account_id and o.connection_id <> r.connection_id) as is_shared
     from source_records r where r.connection_id = $1 and r.kind = 'account' and r.account_id is not null`, [connectionId])).map((row) => [row.external_id, row]));
  const used = new Set<string>();
  const found: { row: ImportBatch["transactions"][number]; other: Elsewhere }[] = [];
  const surePlace = (account: string) => {
    const place = places.get(account);
    return isKnownPlace({ isShared: place?.is_shared ?? false }) ? (place?.account_id ?? "new") : null;
  };
  for (const [place, rows] of Map.groupBy(fresh, (row) => surePlace(row.account))) {
    const candidates = others.filter((other) => !used.has(other.id) && (place === null || other.account === place || !other.is_fed));
    const lines = new Map(rows.map((row) => [row.id, row]));
    const twins = findTwins(rows.map((row) => ({ id: row.id, date: row.on, label: row.label, amount: -(row.baseUnits ?? row.units) || 0 })), candidates);
    for (const [line, twin] of twins as Map<unknown, unknown> as Map<{ id: string }, Elsewhere>) {
      used.add(twin.id);
      found.push({ row: lines.get(line.id)!, other: twin });
    }
  }
  return found;
}

/**
 * An account holds what the source says and nothing else. The app's own import only knew a
 * wallet's value, which would otherwise be counted next to the coins themselves.
 */
async function emptyOtherHoldings(db: Db, spaceId: string, connectionId: string, assets: Map<string, string>, batch: ImportBatch, today: string) {
  const listed = batch.balances.filter(({ on }) => on === today)
    .map(({ account, asset }) => ({ external_id: account, asset_id: assets.get(assetKey(asset)) }));
  if (listed.length === 0) return;
  const emptied = await db.query(
    `with listed as (
       select r.account_id, l.asset_id from jsonb_to_recordset($1::jsonb) as l(external_id text, asset_id uuid)
       join source_records r on r.connection_id = $2 and r.kind = 'account' and r.external_id = l.external_id
     )
     insert into balances (space_id, account_id, asset_id, on_date, units, source)
     select $3, h.account_id, h.asset_id, $4, 0, $5 from holdings_on($4) h
     where h.account_id in (select account_id from listed) and (h.account_id, h.asset_id) not in (select account_id, asset_id from listed)
     on conflict (account_id, asset_id, on_date) do update set units = 0, source = excluded.source, is_estimate = false
     returning account_id`,
    [JSON.stringify(listed), connectionId, spaceId, today, LUNCH_MONEY]);
  if (emptied.length > 0) await moveOn(db);
}

/** Puts new purchases where the app would have: by shop, then by their category. */
export async function sortIntoPlan(db: Db, spaceId: string, batch: ImportBatch, { connectionId, unsorted }: Stored) {
  if (unsorted.length === 0) return;
  const state = await loadState(db, spaceId, false);
  if (!state) return;
  const { currentPlan: plan, spending: log } = state;
  const ids = await readIds(db, spaceId, false);
  const links = await db.query<{ external_id: string; transaction_id: string }>(
    "select external_id, transaction_id from source_records where connection_id = $1 and kind = 'transaction' and transaction_id = any($2::uuid[])",
    [connectionId, unsorted]);
  const rows = new Map(batch.transactions.map((row) => [row.id, row]));
  const items = new Map(plan.budgetItems.map((item) => [item.id, item]));
  const placed = links.flatMap(({ external_id, transaction_id }) => {
    const row = rows.get(external_id);
    if (!row) return [];
    const target = chooseImportedTarget(plan, log, {
      id: external_id, date: row.on, label: row.label, amount: -(row.baseUnits ?? row.units) || 0, category: row.category,
      // Money in without a category is left out as such, not as a transfer.
      kind: row.kind === "transfer" ? "excluded" : row.kind === "spending" || row.kind === "other" ? "spending" : "income",
    }, row.category?.join(CATEGORY_SEPARATOR));
    if (!target) return [];
    const kind = isTransferTarget(target) ? "transfer" : target === NOT_SPENDING ? "other" : "spending";
    const other = getTransferAccount(target);
    const item = items.get(target);
    const categoryId = item ? item.categoryId : kind !== "spending" ? null : target;
    return [{
      id: transaction_id, kind, other_account_id: other ? ids.toRow(other) : null,
      plan_item_id: item ? ids.toRow(item.id) : null, category_id: categoryId ? ids.toRow(categoryId) : null,
      sorted_by: log.rules[merchantKey(row.label)] ? "rule" : "source",
    }];
  });
  await db.query(
    `update transactions t set plan_item_id = p.plan_item_id, category_id = case when p.kind = 'spending' then p.category_id else t.category_id end,
       sorted_by = p.sorted_by, other_account_id = (select ac.id from accounts ac where ac.id = p.other_account_id),
       kind = case when p.kind = 'other' and t.kind not in ('spending', 'transfer') then t.kind else p.kind end
     from jsonb_to_recordset($1::jsonb) as p(id uuid, kind text, other_account_id uuid, plan_item_id uuid, category_id uuid, sorted_by text)
     where t.id = p.id
       -- A rule can point at something that's gone since.
       and (p.plan_item_id is null or exists (select 1 from plan_items i where i.id = p.plan_item_id))
       and (p.category_id is null or exists (select 1 from categories c where c.id = p.category_id))`, [JSON.stringify(placed)]);
}

/** Makes both sides of a move one event, for whatever hasn't been looked at yet. */
export async function linkSides(db: Db) {
  const [fresh] = await db.query("select 1 from transactions where not is_paired limit 1");
  if (!fresh) return;
  const sides = await db.query<Side>(
    `select t.id, t.on_date as date, t.label, -coalesce(t.base_units, t.units)::float8 as amount,
            case when ac.kind <> 'untracked' then t.account_id end as account, t.kind = 'transfer' as "isTransfer",
            t.source_category is null and t.plan_item_id is null and t.category_id is null as "isOpen",
            not t.is_paired as "isNew"
     from transactions t join assets a on a.id = t.asset_id join accounts ac on ac.id = t.account_id
     where a.kind = 'currency' and t.event_id is null and t.kind in ('spending', 'transfer', 'other')
       and ac.kind <> 'untracked' and (t.kind = 'transfer' or (t.source_category is null and t.plan_item_id is null and t.category_id is null))
     order by t.on_date, t.id`);
  const pairs = pairTransfers(sides).map(([out, into]) => ({ one: out.id, two: into.id }));
  await db.query(
    `with pairs as (select gen_random_uuid() as event_id, one, two from jsonb_to_recordset($1::jsonb) as p(one uuid, two uuid))
     update transactions t set event_id = p.event_id, kind = 'transfer' from pairs p where t.id in (p.one, p.two)`,
    [JSON.stringify(pairs)]);
  await db.query("update transactions set is_paired = true where not is_paired");
  if (pairs.length > 0) await moveOn(db);
}
