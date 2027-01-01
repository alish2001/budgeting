import type { Database, Db } from "@/backend/db";
import type { ImportBatch } from "@/backend/imports/batch";
import { assetKey } from "@/backend/imports/batch";
import {
  createLink, endItem, exchange, isOwed, kindOfAccount, nameAccount, PLAID, PlaidError, readAccounts, readNews, readPlaidNews,
  type PlaidAccount, type PlaidNews, type PlaidSettings,
} from "@/backend/imports/plaid";
import { findElsewhere, linkSides, moveOn, sortIntoPlan } from "@/backend/imports/sync";
import { findBatchAssets, forgetTransactions, saveRecords, storeBatch } from "@/backend/imports/write";
import { refreshEstimates } from "@/backend/prices/estimates";
import { refreshMarketPrices } from "@/backend/prices/market";
import { marketSources } from "@/backend/prices/sources";
import type { Vault } from "@/backend/vault";
import { isDue, type BankAccount, type BankFailure, type BankReview, type Banks, type Place } from "@/lib/banks";

/** Everything needed to talk to Plaid for someone. */
export interface Desk {
  database: Database;
  vault: Vault;
  plaid: PlaidSettings;
}

/** Leaves room to store what was read before the host's own limit of a minute. */
const TIME_LIMIT_MS = 45_000;

interface Row {
  id: string;
  label: string | null;
  institution_id: string | null;
  is_paused: boolean;
  is_catching_up: boolean;
  last_synced_at: string | Date | null;
  problem: BankFailure | null;
  cursor: string | null;
  external_id: string;
}

interface Live extends Row {
  sealed: string;
}

/** The person's banks that are still connected. Looked up as them first, so nobody else's token is ever read. */
async function listLive(database: Database, userId: string): Promise<Live[]> {
  const rows = await database.asUser(userId, (db) => db.query<Row>(
    `select id, label, institution_id, is_paused, is_catching_up, last_synced_at, problem, cursor, external_id
     from connections where source = $1 order by label, id`, [PLAID]));
  if (rows.length === 0) return [];
  const keys = await database.asSystem((db) => db.query<{ connection_id: string; sealed: string }>(
    "select connection_id, sealed from connection_keys where connection_id = any($1::uuid[])", [rows.map(({ id }) => id)]));
  const sealed = new Map(keys.map((key) => [key.connection_id, key.sealed]));
  return rows.flatMap((row) => (sealed.has(row.id) ? [{ ...row, sealed: sealed.get(row.id)! }] : []));
}

async function findLive(database: Database, userId: string, id: string): Promise<Live> {
  const found = (await listLive(database, userId)).find((bank) => bank.id === id);
  if (!found) throw new PlaidError("gone", "NOT_CONNECTED");
  return found;
}

function open({ vault }: Desk, bank: Live): string {
  try {
    return vault.open(bank.sealed, bank.id);
  } catch {
    // Sealed with another server's secret, such as in a preview's copy of the database.
    throw new PlaidError("gone", "SEALED_ELSEWHERE");
  }
}

/** Every bank ever connected counts: on Plaid's Trial, ending one doesn't free its place. */
async function countPlaces(db: Db, spaceId: string): Promise<{ person: number; everyone: number }> {
  const [count] = await db.query<{ person: number; everyone: number }>(
    "select count(*)::int as everyone, (count(*) filter (where space_id = $2))::int as person from connections where source = $1", [PLAID, spaceId]);
  return count;
}

const roomFor = ({ limits }: PlaidSettings, used: { person: number; everyone: number }) =>
  Math.max(0, Math.min(limits.person - used.person, limits.everyone - used.everyone));

const spaceOf = (database: Database, userId: string) => database.asUser(userId, async (_, spaceId) => spaceId);

export async function getBanks({ database, plaid }: Pick<Desk, "database" | "plaid">, userId: string): Promise<Banks> {
  const live = await listLive(database, userId);
  const spaceId = await spaceOf(database, userId);
  const left = roomFor(plaid, await database.asSystem((db) => countPlaces(db, spaceId)));
  return {
    isAvailable: true, isTest: plaid.isTest, left: Number.isFinite(left) ? left : null,
    banks: live.map((bank) => ({ id: bank.id, name: bank.label ?? "Your bank", ...toBank(bank) })),
  };
}

const toBank = (row: Row) => ({
  isWaiting: row.is_paused, isCatchingUp: row.is_catching_up, problem: row.problem,
  lastSyncedAt: row.last_synced_at && !row.is_paused ? new Date(row.last_synced_at).toISOString() : null,
});

/** Opens Plaid's window for a new bank, or to sign in to one again. */
export async function startLink(desk: Desk, userId: string, bankId: string | null): Promise<string> {
  if (bankId) return createLink(desk.plaid, userId, open(desk, await findLive(desk.database, userId, bankId)));
  const { left } = await getBanks(desk, userId);
  if (left === 0) throw new PlaidError("full");
  return createLink(desk.plaid, userId);
}

export interface NewBank {
  publicToken: string;
  /** What Plaid's window said was picked. */
  name: string;
  institutionId: string | null;
  accounts: { name: string; mask: string | null }[];
}

/**
 * Keeps a bank someone just signed in to. Until the exchange it costs nothing and takes no
 * place, so everything that could be wrong is looked at before. Brings nothing in yet.
 */
export async function connectBank(desk: Desk, userId: string, bank: NewBank): Promise<string> {
  const { database, vault, plaid } = desk;
  const before = await findSame(desk, userId, bank);
  if (before === "connected") throw new PlaidError("twice");
  const spaceId = await spaceOf(database, userId);
  // The place is taken first, one person at a time, so two can't both get the last one.
  const id = await database.asSystem(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtext('banks'))");
    if (roomFor(plaid, await countPlaces(db, spaceId)) < 1) throw new PlaidError("full");
    const [row] = await db.query<{ id: string }>(
      `insert into connections (space_id, source, external_id, label, institution_id, is_paused)
       values ($1, $2, 'taken:' || gen_random_uuid(), $3, $4, true) returning id`, [spaceId, PLAID, bank.name, bank.institutionId]);
    return row.id;
  });
  let token: string | null = null;
  try {
    const item = await exchange(plaid, bank.publicToken);
    token = item.token;
    await database.asSystem(async (db) => {
      await db.query("update connections set external_id = $2 where id = $1", [id, item.itemId]);
      await db.query("insert into connection_keys (connection_id, sealed) values ($1, $2)", [id, vault.seal(item.token, id)]);
    });
    // What took the place of one that stopped working. Not being able to end that isn't a reason to fail.
    for (const gone of before) await disconnectBank(desk, userId, gone).catch(() => null);
    return id;
  } catch (error) {
    // A token nobody has can't be ended later, and would be paid for until then.
    if (token) await endItem(plaid, token).catch(() => console.error("Plaid: a connection was made but not kept, and couldn’t be ended"));
    // Once it was exchanged it used up a place for good, whatever came of it.
    if (!token) await database.asSystem((db) => db.query("delete from connections where id = $1", [id]));
    throw error;
  }
}

const sameAccount = (a: { name: string; mask: string | null }, b: { name: string; mask: string | null }) =>
  a.mask === b.mask && a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

/**
 * The same login a second time would be paid for twice and count everything twice. Gives
 * back the ones at that bank that no longer work, which a new one replaces.
 */
async function findSame(desk: Desk, userId: string, bank: NewBank): Promise<"connected" | string[]> {
  if (!bank.institutionId) return [];
  const same = (await listLive(desk.database, userId)).filter(({ institution_id }) => institution_id === bank.institutionId);
  const gone: string[] = [];
  for (const known of same) {
    let accounts: { name: string; mask: string | null }[];
    try {
      accounts = await readAccounts(desk.plaid, open(desk, known));
    } catch (error) {
      if (error instanceof PlaidError && error.reason === "gone") {
        gone.push(known.id);
        continue;
      }
      // It may be waiting for someone to sign in again. What it said last time will do.
      accounts = await desk.database.asUser(userId, (db) => db.query<{ name: string; mask: string | null }>(
        "select payload->>'name' as name, payload->>'mask' as mask from source_records where connection_id = $1 and kind = 'account' and payload is not null", [known.id]));
    }
    if (accounts.some((one) => bank.accounts.some((other) => sameAccount(one, other)))) return "connected";
  }
  return gone;
}

const DEBTS = ["credit_card", "line_of_credit", "loan", "mortgage"];
const wordsOf = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1 && word !== "bank"));

interface Here {
  id: string;
  name: string;
  side: "own" | "owe";
  institution: string | null;
  masks: string[];
}

/** What's here that an account at the bank could be. One that another connected bank feeds can't. */
const listHere = (db: Db, live: string[]) => db.query<Here>(
  `select ac.id, ac.name, case when ac.kind = any($1::text[]) then 'owe' else 'own' end as side, ac.institution,
          array(select distinct r.payload->>'mask' from source_records r where r.account_id = ac.id and r.payload->>'mask' <> '') as masks
   from accounts ac
   where ac.closed_on is null and ac.kind not in ('untracked', 'property', 'vehicle', 'wallet')
     and not exists (select 1 from source_records r where r.account_id = ac.id and r.connection_id = any($2::uuid[]))
   order by ac.sort_order, ac.created_at, ac.id`, [DEBTS, live]);

function isLikely(account: { name: string; mask: string | null; side: string }, bank: string, here: Here): boolean {
  if (here.side !== account.side) return false;
  if (account.mask && here.masks.length > 0) {
    // Few digits, so two banks can share them. The name has to go with it, when there is one.
    const words = wordsOf(`${here.institution ?? ""} ${here.name}`);
    return here.masks.includes(account.mask) && (!here.institution || [...wordsOf(`${bank} ${account.name}`)].some((word) => words.has(word)));
  }
  return here.name.trim().toLowerCase() === account.name.trim().toLowerCase();
}

/** The accounts at a bank, each with what it most likely is, for the person to look over. */
export async function reviewBank(desk: Desk, userId: string, bankId: string): Promise<BankReview> {
  const live = await listLive(desk.database, userId);
  const bank = live.find(({ id }) => id === bankId);
  if (!bank) throw new PlaidError("gone", "NOT_CONNECTED");
  const accounts = await readAccounts(desk.plaid, open(desk, bank));
  const name = bank.label ?? "Your bank";
  return desk.database.asUser(userId, async (db) => {
    const here = await listHere(db, live.flatMap(({ id }) => (id === bankId ? [] : [id])));
    const records = await db.query<{ external_id: string; account_id: string | null }>(
      "select external_id, account_id from source_records where connection_id = $1 and kind = 'account'", [bankId]);
    const known = new Map(records.map((record) => [record.external_id, record.account_id ?? "skip"]));
    const taken = new Set<string>(known.values());
    return {
      id: bankId, name, here: here.map(({ id, name: label, side }) => ({ id, name: label, side })),
      accounts: accounts.map((raw): BankAccount => {
        const side = isOwed(kindOfAccount(raw)) ? "owe" : "own";
        const account = { name: nameAccount(raw, name), mask: raw.mask, side } as const;
        const likely = here.find((one) => !taken.has(one.id) && isLikely(account, name, one));
        const place: Place = known.get(raw.account_id) ?? likely?.id ?? "new";
        taken.add(place);
        const { current, iso_currency_code, unofficial_currency_code } = raw.balances;
        return {
          id: raw.account_id, ...account, place,
          value: current === null ? null : side === "owe" ? -current || 0 : current, currency: iso_currency_code ?? unofficial_currency_code ?? "CAD",
        };
      }),
    };
  });
}

export class BadPlaces extends Error {}

/** What the person decided about each account. From here on the bank is read. */
export async function placeAccounts(desk: Desk, userId: string, bankId: string, places: Record<string, Place>): Promise<void> {
  const live = await listLive(desk.database, userId);
  const bank = live.find(({ id }) => id === bankId);
  if (!bank) throw new PlaidError("gone", "NOT_CONNECTED");
  const accounts = await readAccounts(desk.plaid, open(desk, bank));
  await desk.database.asUser(userId, async (db, spaceId): Promise<void> => {
    const here = new Map((await listHere(db, live.flatMap(({ id }) => (id === bankId ? [] : [id])))).map((one) => [one.id, one]));
    const used = new Set<string>();
    const rows = accounts.flatMap((raw): { external_id: string; payload?: unknown; account_id: string | null }[] => {
      const place = places[raw.account_id];
      if (place === undefined) throw new BadPlaces("An account without a place");
      if (place === "new") return [];
      if (place === "skip") return [{ external_id: raw.account_id, payload: raw, account_id: null }];
      const same = here.get(place);
      if (!same || used.has(place) || same.side !== (isOwed(kindOfAccount(raw)) ? "owe" : "own")) throw new BadPlaces("Not a place for that account");
      used.add(place);
      return [{ external_id: raw.account_id, account_id: place }];
    });
    const [waiting] = await db.query("update connections set is_paused = false, cursor = null, problem = null where id = $1 and is_paused returning id", [bankId]);
    // Said already, in another tab.
    if (!waiting) return;
    await db.query("delete from source_records where connection_id = $1 and kind = 'account'", [bankId]);
    await saveRecords(db, spaceId, bankId, "account", rows);
  });
}

/**
 * Cuts a bank off, at Plaid first: a token that was forgotten here but not ended there
 * would be paid for forever. What it brought in stays.
 */
export async function disconnectBank(desk: Desk, userId: string, bankId: string): Promise<void> {
  const bank = (await listLive(desk.database, userId)).find(({ id }) => id === bankId);
  if (!bank) return;
  let token: string | null = null;
  try {
    token = open(desk, bank);
  } catch {
    console.error("Plaid: forgot a token this server can’t open, so it may still have to be ended in Plaid’s dashboard. Connection", bank.id);
  }
  if (token) await endItem(desk.plaid, token);
  await desk.database.asSystem((db) => db.query("delete from connection_keys where connection_id = $1", [bankId]));
}

// ---------------------------------------------------------------------------
// Keeping up
// ---------------------------------------------------------------------------

/** Reads every connected bank, or only those not read lately. Says whether anything here changed. */
export async function syncBanks(desk: Desk, userId: string, today: string, { isLazy = false, prices = marketSources() } = {}): Promise<boolean> {
  const live = await listLive(desk.database, userId);
  const due = live.filter((bank) => (isLazy ? isDue(toBank(bank)) : !bank.is_paused));
  if (due.length === 0) return false;
  // Never a reason to fail: the last rate still stands.
  await refreshMarketPrices(desk.database, prices, today, userId).catch(() => null);
  const signal = AbortSignal.timeout(TIME_LIMIT_MS);
  const results = await Promise.allSettled(due.map(async (bank) => ({ bank, news: await readNews(desk.plaid, open(desk, bank), bank.cursor, signal) })));
  let hasChanged = false;
  // One after the other, so the two sides of a move between banks find each other.
  for (const [index, result] of results.entries()) {
    try {
      if (result.status === "rejected") throw result.reason;
      hasChanged = (await storeNews(desk.database, userId, due[index], result.value.news, today)) || hasChanged;
    } catch (error) {
      if (!(error instanceof PlaidError)) console.error("Bank sync:", error instanceof Error ? error.message : "unknown");
      const problem: BankFailure = error instanceof PlaidError ? error.reason : "failed";
      await desk.database.asUser(userId, (db) => db.query("update connections set problem = $2 where id = $1", [due[index].id, problem]));
    }
  }
  return hasChanged;
}

/** All of it happens or none of it does, the cursor included, so nothing is ever skipped. */
export async function storeNews(database: Database, userId: string, bank: Pick<Row, "id" | "external_id" | "label" | "cursor">, news: PlaidNews, today: string): Promise<boolean> {
  const batch = readPlaidNews(news, { login: bank.external_id, bank: bank.label ?? "Your bank", today });
  const assets = await findBatchAssets(database, batch);
  return database.asUser(userId, async (db, spaceId) => {
    const revisionOf = async () => (await db.query<{ revision: number }>("select revision from plans where is_current"))[0]?.revision;
    const [now] = await db.query<{ cursor: string | null }>("select cursor from connections where id = $1 and not is_paused for update", [bank.id]);
    // Disconnected, started over, or another tab stored the same news first.
    if (!now || now.cursor !== bank.cursor) return false;
    const before = await revisionOf();

    await followAccountIds(db, spaceId, bank.id, news.accounts);
    await convert(db, spaceId, assets, batch);
    const gone = await db.query<{ external_id: string; transaction_id: string }>(
      `select external_id, transaction_id from source_records
       where connection_id = $1 and kind = 'transaction' and transaction_id is not null and external_id = any($2::text[])`, [bank.id, news.removed]);
    await forgetTransactions(db, bank.id, gone);
    if (gone.length > 0) await moveOn(db);
    const transactions = await leaveToOthers(db, spaceId, bank.id, batch.transactions);
    const stored = await storeBatch(db, spaceId, assets, { ...batch, transactions });
    await sortIntoPlan(db, spaceId, batch, stored);
    await linkSides(db);
    await refreshEstimates(db, today);
    await db.query("update connections set problem = null, cursor = $2, is_catching_up = $3 where id = $1", [bank.id, news.cursor || null, news.isCatchingUp]);
    return (await revisionOf()) !== before;
  });
}

/** Plaid can give an account a new id, such as when the bank renames it. It is still the same account. */
async function followAccountIds(db: Db, spaceId: string, connectionId: string, accounts: PlaidAccount[]) {
  const records = await db.query<{ external_id: string; account_id: string | null; mask: string | null; type: string | null; subtype: string | null }>(
    `select external_id, account_id, payload->>'mask' as mask, payload->>'type' as type, payload->>'subtype' as subtype
     from source_records where connection_id = $1 and kind = 'account'`, [connectionId]);
  const listed = new Set(accounts.map(({ account_id }) => account_id));
  const missing = records.filter(({ external_id }) => !listed.has(external_id));
  for (const account of accounts) {
    if (!account.mask || records.some(({ external_id }) => external_id === account.account_id)) continue;
    const same = missing.filter(({ mask, type, subtype }) => mask === account.mask && type === account.type && subtype === account.subtype);
    if (same.length !== 1) continue;
    await saveRecords(db, spaceId, connectionId, "account", [{ external_id: account.account_id, account_id: same[0].account_id }]);
    await db.query("delete from source_records where connection_id = $1 and kind = 'account' and external_id = $2", [connectionId, same[0].external_id]);
  }
}

/** What a purchase in another currency came to in the person's own, at that day's rate. */
async function convert(db: Db, spaceId: string, assets: Map<string, string>, batch: ImportBatch) {
  const [base] = await db.query<{ id: string }>(
    "select a.id from assets a join spaces me on me.base_currency = a.symbol where a.kind = 'currency' and me.id = $1", [spaceId]);
  const foreign = batch.transactions.filter(({ asset }) => assets.get(assetKey(asset)) !== base?.id);
  if (!base || foreign.length === 0) return;
  const wanted = [...new Map(foreign.map(({ asset, on }) => [`${assetKey(asset)}|${on}`, { asset_id: assets.get(assetKey(asset)), on }])).values()];
  const rates = await db.query<{ asset_id: string; on: string; rate: number | null }>(
    `select w.asset_id, w."on", (
        -- Everything is priced in US dollars, which have no price of their own.
        coalesce((select p.price from prices p where p.asset_id = w.asset_id and p.on_date <= w."on" order by p.on_date desc limit 1), case when a.symbol = 'USD' then 1 end)
        / coalesce((select p.price from prices p where p.asset_id = $2 and p.on_date <= w."on" order by p.on_date desc limit 1), case when b.symbol = 'USD' then 1 end)
      )::float8 as rate
     from jsonb_to_recordset($1::jsonb) as w(asset_id uuid, "on" date) join assets a on a.id = w.asset_id join assets b on b.id = $2`,
    [JSON.stringify(wanted), base.id]);
  const rateOf = new Map(rates.map(({ asset_id, on, rate }) => [`${asset_id}|${on}`, rate]));
  for (const row of foreign) {
    const rate = rateOf.get(`${assets.get(assetKey(row.asset))}|${row.on}`);
    if (rate) row.baseUnits = Math.round(row.units * rate * 100) / 100;
  }
}

/**
 * A purchase that's here already stays one purchase. One from a bank file or typed in
 * becomes the bank's. One that Lunch Money brought keeps following Lunch Money, where the
 * person sorts into categories of their own. Returns what's left for the bank to say.
 */
async function leaveToOthers(db: Db, spaceId: string, connectionId: string, transactions: ImportBatch["transactions"]) {
  if (transactions.length === 0) return transactions;
  const ids = transactions.map(({ id }) => id);
  const known = new Map((await db.query<{ external_id: string; transaction_id: string | null; is_shared: boolean }>(
    `select r.external_id, r.transaction_id, exists (
        select 1 from source_records o where o.space_id = r.space_id and o.transaction_id = r.transaction_id and o.connection_id <> r.connection_id) as is_shared
     from source_records r where r.connection_id = $1 and r.kind = 'transaction' and r.external_id = any($2::text[])`, [connectionId, ids])).map((row) => [row.external_id, row]));
  const places = new Map((await db.query<{ external_id: string; account_id: string | null }>(
    "select external_id, account_id from source_records where connection_id = $1 and kind = 'account'", [connectionId])).map((row) => [row.external_id, row.account_id]));
  const left = new Set(ids.filter((id) => !known.get(id)?.is_shared));
  const fresh = transactions.filter(({ id, account }) => !known.has(id) && places.get(account) !== null);
  const records: { external_id: string; transaction_id: string; payload?: unknown }[] = [];
  for (const { row, other } of await findElsewhere(db, connectionId, fresh, () => true)) {
    records.push({ external_id: row.id, transaction_id: other.id, ...(other.is_sourced && { payload: row.raw }) });
    if (other.is_sourced) left.delete(row.id);
  }
  // Said again about one that another source looks after: only kept, in its own words.
  for (const row of transactions) {
    const before = known.get(row.id);
    if (before?.is_shared && before.transaction_id) records.push({ external_id: row.id, transaction_id: before.transaction_id, payload: row.raw });
  }
  await saveRecords(db, spaceId, connectionId, "transaction", records);
  return transactions.filter(({ id }) => left.has(id));
}

