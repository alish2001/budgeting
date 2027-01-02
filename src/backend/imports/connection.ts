import { loadState, saveState } from "@/backend/plan-store";
import { syncTransactions } from "@/lib/spending";
import { transactionDelta } from "@/lib/spending-patch";
import type { Database } from "@/backend/db";
import { askWhoseKey, fetchLunchMoney, LUNCH_MONEY, toRecord } from "@/backend/imports/lunch-money";
import { syncLunchMoney } from "@/backend/imports/sync";
import { findAssets, saveRecords, type ImportCounts } from "@/backend/imports/write";
import { refreshMarketPrices } from "@/backend/prices/market";
import { marketSources } from "@/backend/prices/sources";
import type { Vault } from "@/backend/vault";
import type { ImportedData } from "@/lib/account-import";
import { LunchMoneyError, readLunchMoney, type LunchMoneyFailure } from "@/lib/lunch-money";
import type { LunchMoneyConnection } from "@/lib/lunch-money-connection";

/** Long enough for years of purchases, short enough for any host to allow. */
const TIME_LIMIT_MS = 50_000;
/** Waiting out Lunch Money's limit for longer than this would run into ours. */
const LONGEST_WAIT_MS = 15_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.min(ms, LONGEST_WAIT_MS)));

/** What the browser may know. The key itself never leaves the server again. */
export function getConnection(database: Database, userId: string, vault: Vault | null): Promise<LunchMoneyConnection> {
  return find(database, userId).then((row) => ({
    canSave: vault !== null,
    isSaved: row?.sealed != null,
    isPaused: row?.sealed != null && row.is_paused,
    lastSyncedAt: row?.sealed != null && row.last_synced_at ? new Date(row.last_synced_at).toISOString() : null,
    problem: row?.sealed != null ? (row.problem as LunchMoneyFailure | null) : null,
  }));
}

interface Row {
  id: string;
  sealed: string | null;
  last_synced_at: string | Date | null;
  reads_since: string | null;
  problem: string | null;
  is_paused: boolean;
}

/** As the person first, so only their own connection is ever looked up as the system. */
async function find(database: Database, userId: string): Promise<Row | null> {
  const [row] = await database.asUser(userId, (db) =>
    db.query<Omit<Row, "sealed">>("select id, last_synced_at, reads_since, problem, is_paused from connections where source = $1 and external_id = ''", [LUNCH_MONEY]));
  if (!row) return null;
  const [key] = await database.asSystem((db) => db.query<{ sealed: string }>("select sealed from connection_keys where connection_id = $1", [row.id]));
  return { ...row, sealed: key?.sealed ?? null };
}

export interface SaveKey {
  /** Null goes on with the one that's saved. */
  key: string | null;
  /** The first day to keep up with. Null keeps the one from before. */
  since: string | null;
  /** App ids of accounts the person chose not to bring in. */
  leftOut: string[];
}

/** Tries a key, then keeps it, and starts syncing if that was paused. Throws a LunchMoneyError for one that doesn't work. */
export async function saveKey(database: Database, userId: string, vault: Vault, { key: newKey, since, leftOut }: SaveKey): Promise<void> {
  const key = newKey ?? (await readKey(database, userId, vault));
  if (!key) throw new LunchMoneyError("key");
  const me = await askWhoseKey({ key, signal: AbortSignal.timeout(TIME_LIMIT_MS), wait });
  const currency = typeof me.primary_currency === "string" ? me.primary_currency.toUpperCase() : "CAD";
  const id = await database.asUser(userId, async (db, spaceId) => {
    const [connection] = await db.query<{ id: string }>(
      `insert into connections (space_id, source, reads_since) values ($1, $2, $3)
       on conflict (space_id, source, external_id) do update set reads_since = coalesce(excluded.reads_since, connections.reads_since), problem = null, last_synced_at = null, is_paused = false
       returning id`, [spaceId, LUNCH_MONEY, since]);
    // Pointing at nothing is how an account that isn't wanted is remembered.
    await saveRecords(db, spaceId, connection.id, "account",
      leftOut.flatMap((appId) => {
        const record = toRecord(appId);
        return record?.kind === "account" ? [{ external_id: record.externalId }] : [];
      }));
    return connection.id;
  });
  await countIn(database, userId, currency);
  await database.asSystem((db) => db.query(
    `insert into connection_keys (connection_id, sealed) values ($1, $2)
     on conflict (connection_id) do update set sealed = excluded.sealed, created_at = now()`, [id, vault.seal(key, id)]));
}

/**
 * The app shows plain amounts, which are in whatever Lunch Money counts in. A space starts
 * out in Canadian dollars, so for someone else those need the right name.
 */
async function countIn(database: Database, userId: string, currency: string) {
  if (!/^[A-Z]{3}$/.test(currency)) return;
  const assets = await findAssets(database, [{ kind: "currency", symbol: currency }]);
  await database.asUser(userId, async (db, spaceId) => {
    const [before] = await db.query<{ id: string }>(
      `select a.id from spaces me join assets a on a.kind = 'currency' and a.symbol = me.base_currency where me.id = $1 and me.base_currency <> $2`, [spaceId, currency]);
    if (!before) return;
    const now = assets.get(`currency:${currency}`);
    // Only what the app wrote: a source says which currency it means.
    await db.query("update balances b set asset_id = $2 where asset_id = $1 and not exists (select 1 from balances o where (o.account_id, o.asset_id, o.on_date) = (b.account_id, $2, b.on_date))", [before.id, now]);
    await db.query("update transactions set asset_id = $2 where asset_id = $1 and base_units is null", [before.id, now]);
    await db.query("update spaces set base_currency = $2 where id = $1", [spaceId, currency]);
  });
}

/** Forgets the key. Everything it brought in stays. */
export async function removeKey(database: Database, userId: string): Promise<void> {
  const row = await find(database, userId);
  if (row) await database.asSystem((db) => db.query("delete from connection_keys where connection_id = $1", [row.id]));
}

export type SyncResult = { counts: ImportCounts } | { problem: LunchMoneyFailure } | null;

async function readKey(database: Database, userId: string, vault: Vault): Promise<string | null> {
  const row = await find(database, userId);
  return row?.sealed ? open(vault, row.sealed, row.id) : null;
}

/** For the in-app importer, when the person has a key saved: their browser can't have it back. */
export async function readWithSavedKey(database: Database, userId: string, vault: Vault, since: string, until: string): Promise<ImportedData | null> {
  const key = await readKey(database, userId, vault);
  return key
    ? readLunchMoney({ key, since, until, signal: AbortSignal.timeout(TIME_LIMIT_MS), onProgress: () => {}, wait, api: process.env.LUNCH_MONEY_API })
    : null;
}

/** Null when there is no key saved, or it's paused. A sync that fails changes nothing but `problem`. */
export async function sync(database: Database, userId: string, vault: Vault, today: string, prices = marketSources(), full = false): Promise<SyncResult> {
  const row = await find(database, userId);
  if (!row?.sealed || row.is_paused) return null;
  try {
    const key = open(vault, row.sealed, row.id);
    // Groups read before their members were kept can't be told from a bank's own lines. Reading it all once fixes that.
    const [old] = await database.asUser(userId, (db) => db.query(
      `select 1 from source_records where connection_id = $1 and kind = 'transaction' and payload->>'is_group_parent' = 'true' and payload->'parts' is null
         and exists (select 1 from connections where source = 'plaid' and not is_paused) limit 1`, [row.id]));
    const [data] = await Promise.all([
      fetchLunchMoney({ key, lastSync: full || old ? null : row.last_synced_at, since: row.reads_since ?? `${Number(today.slice(0, 4)) - 1}${today.slice(4, 7)}-01`, until: today, signal: AbortSignal.timeout(TIME_LIMIT_MS), wait }),
      // Never a reason to fail: the last rate still stands.
      refreshMarketPrices(database, prices, today, userId).catch(() => null),
    ]);
    const counts = await syncLunchMoney(database, userId, data, today, row.id);
    // Again for coins this just brought in, while what Lunch Money says they're worth is fresh.
    await refreshMarketPrices(database, prices, today, userId).catch(() => null);
    return { counts };
  } catch (error) {
    const problem = error instanceof LunchMoneyError ? error.reason : "failed";
    // Never the error itself for one of Lunch Money's: its reason says enough.
    if (!(error instanceof LunchMoneyError)) console.error("Lunch Money sync:", error instanceof Error ? error.message : "unknown");
    await database.asUser(userId, (db) => db.query("update connections set problem = $2 where id = $1", [row.id, problem]));
    return { problem };
  }
}

function open(vault: Vault, sealed: string, owner: string): string {
  try {
    return vault.open(sealed, owner);
  } catch {
    // Sealed with another server's secret, such as in a preview's copy of the database.
    throw new LunchMoneyError("key");
  }
}

/** One-time imports use the signed-in person's saved plan and never retain the key. */
export async function importOnce(database: Database, userId: string, key: string, since: string, today: string) {
  const data = await readLunchMoney({
    key, since, until: today, signal: AbortSignal.timeout(TIME_LIMIT_MS), onProgress: () => {}, wait, api: process.env.LUNCH_MONEY_API,
  });
  return database.asUser(userId, async (db, space) => {
    const state = await loadState(db, space);
    if (!state) throw new Error("Save the plan before importing");
    const spending = syncTransactions(state.spending, state.currentPlan, data);
    const delta = transactionDelta(state.spending.transactions, spending.transactions);
    await saveState(db, space, {
      spending: { ...spending, transactions: delta.upserts }, deletedIds: delta.deletes, keepRules: true,
    }, { revision: state.revision, today });
    return { changed: delta.upserts.length, removed: delta.deletes.length };
  });
}
