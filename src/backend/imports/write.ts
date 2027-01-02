import { insertRows, type Database, type Db } from "@/backend/db";
import { assetKey, codeOf, type AssetRef, type ImportBatch } from "@/backend/imports/batch";
import { toUuid } from "@/backend/ids";
import { merchantKey } from "@/lib/spending";

export interface ImportCounts {
  accounts: number;
  added: number;
  updated: number;
  /** Already here from another source, such as a bank file. */
  duplicates: number;
  /** Gone at the source, so gone here. */
  removed: number;
}

export interface Stored extends ImportCounts {
  connectionId: string;
  /** Rows that are new, or that the source put in another category. */
  unsorted: string[];
}

/** Stores what a source brought in. Bringing the same thing in twice changes nothing. */
export async function writeBatch(
  database: Database,
  userId: string,
  batch: ImportBatch,
): Promise<ImportCounts> {
  const assets = await findBatchAssets(database, batch);
  return database.asUser(userId, async (db, spaceId) => {
    const { accounts, added, updated, duplicates, removed } = await storeBatch(db, spaceId, assets, batch);
    return { accounts, added, updated, duplicates, removed };
  });
}

export const findBatchAssets = (database: Database, batch: ImportBatch) =>
  findAssets(database, [...batch.balances, ...batch.transactions, ...(batch.quotes ?? [])].map(({ asset }) => asset));

/** The same, as part of something bigger. `assets` comes from `findBatchAssets`. */
export async function storeBatch(db: Db, spaceId: string, assets: Map<string, string>, batch: ImportBatch): Promise<Stored> {
  const [connection] = await db.query<{ id: string }>(
    `insert into connections (space_id, source, external_id, last_synced_at) values ($1, $2, $3, now())
     on conflict (space_id, source, external_id) do update set last_synced_at = now() returning id`,
    [spaceId, batch.source, batch.login ?? ""],
  );
  const { accounts, removed } = await linkAccounts(db, spaceId, connection.id, batch);
  const categories = await findCategories(db, spaceId, batch.hasOwnCategories ? [] : batch.transactions.flatMap(({ category }) => (category ? [category] : [])));
  const merchants = await findMerchants(db, spaceId, batch.transactions.map(({ label }) => label));

  // Two readings of one day in one batch: the later one stands.
  const readings = new Map(batch.balances.map((row) => [`${row.account}|${assetKey(row.asset)}|${row.on}`, row]));
  const moved = await insertRows<{ account_id: string }>(db, "balances",
    { space_id: "uuid", account_id: "uuid", asset_id: "uuid", on_date: "date", units: "numeric", source: "text" },
    [...readings.values()].filter(({ account }) => !removed.has(account)).map((row) => ({
      space_id: spaceId, account_id: accounts.get(row.account), asset_id: assets.get(assetKey(row.asset)),
      on_date: row.on, units: row.units, source: batch.source,
    })),
    // What a person typed in outranks a feed.
    `on conflict (account_id, asset_id, on_date) do update
       set units = excluded.units, source = excluded.source, is_estimate = false
       where balances.source <> 'person' and (balances.units <> excluded.units or balances.is_estimate)
     returning account_id`);

  const rows = batch.transactions.filter(({ account }) => !removed.has(account)).map((row) => ({
    external_id: row.id, payload: row.raw ?? null,
    account_id: accounts.get(row.account), asset_id: assets.get(assetKey(row.asset)),
    on_date: row.on, units: row.units, base_units: row.baseUnits ?? null, kind: row.kind, label: row.label, unit_price: row.unitPrice ?? null,
    merchant_id: merchants.get(merchantKey(row.label)) ?? null,
    category_id: row.category && !batch.hasOwnCategories ? (categories.get(row.category.join("\n")) ?? null) : null,
    source_category: row.category?.join(" › ") ?? null, note: row.note ?? null, event_id: row.link ? toUuid(row.link, spaceId) : null,
  }));
  const [{ links, resorted, ...counts }] = await db.query<{ links: { external_id: string; transaction_id: string; is_new: boolean }[]; resorted: string[]; added: number; updated: number; duplicates: number }>(`
    with incoming as (
      select * from jsonb_to_recordset($1::jsonb) as r(
        external_id text, payload jsonb, account_id uuid, asset_id uuid, on_date date, units numeric, base_units numeric, kind text,
        label text, unit_price numeric, merchant_id uuid, category_id uuid, source_category text, note text, event_id uuid)
    ),
    fresh as (
      -- Two coffees on one day are both real; only as many as are here already are repeats.
      select i.*, gen_random_uuid() as new_id,
             row_number() over (partition by account_id, asset_id, on_date, units order by external_id) as nth
      from incoming i
      where not exists (
        select 1 from source_records r
        where r.connection_id = $3 and r.kind = 'transaction' and r.external_id = i.external_id)
    ),
    elsewhere as (
      -- Purchases another source brought. Typed ones are the person's business.
      select t.id, account_id, asset_id, on_date, units,
             row_number() over (partition by account_id, asset_id, on_date, units order by t.created_at, t.id) as nth
      from transactions t
      where t.space_id = $2
        and exists (select 1 from source_records r where r.space_id = $2 and r.transaction_id = t.id)
        and not exists (select 1 from source_records r where r.space_id = $2 and r.transaction_id = t.id and r.connection_id = $3)
    ),
    placed as (
      select f.*, e.id as same_id from fresh f left join elsewhere e using (account_id, asset_id, on_date, units, nth)
    ),
    added as (
      insert into transactions (id, space_id, account_id, asset_id, on_date, units, base_units, kind, label, unit_price,
                                merchant_id, category_id, sorted_by, source_category, note, event_id)
      select new_id, $2, account_id, asset_id, on_date, units, base_units, kind, label, unit_price, merchant_id, category_id,
             case when category_id is not null then 'source' end, source_category, note, event_id
      from placed where same_id is null
      returning id
    ),
    changed as (
      -- The source may correct what happened. Until it says something new, what the person
      -- changed here stands, and so does how they sorted it until it's put elsewhere there.
      select i.*, t.id, e.now_event_id, (i.source_category is distinct from t.source_category
               -- The first this source says about one that was here already. How the person sorted it stands.
               and not (nullif(r.payload, 'null') is null and t.source_category is not null and coalesce(t.sorted_by, 'source') <> 'source')
               and (t.source_category is not null or (t.plan_item_id is null and t.category_id is null)))
               -- Grouped there with the other side of the same move.
               or (i.event_id is not null and t.event_id is distinct from i.event_id) as is_resorted
      from incoming i
      join source_records r on r.connection_id = $3 and r.kind = 'transaction' and r.external_id = i.external_id
      join transactions t on t.space_id = $2 and t.id = r.transaction_id
      -- A group taken apart there comes apart here. A link that was made here stays.
      cross join lateral (select case when i.event_id is null and r.payload->>'group_parent_id' is null then t.event_id else i.event_id end as now_event_id) e
      where (nullif(i.payload, 'null') is null or nullif(r.payload, 'null') is null or i.payload - 'parts' <> r.payload - 'parts')
        and (t.on_date, t.units, t.base_units, t.label, t.account_id, t.asset_id, t.source_category, coalesce(t.note, ''), t.event_id)
          is distinct from (i.on_date, i.units, i.base_units, i.label, i.account_id, i.asset_id, i.source_category, coalesce(i.note, t.note, ''), e.now_event_id)
    ),
    updated as (
      update transactions t set on_date = c.on_date, units = c.units, base_units = c.base_units, label = c.label,
        merchant_id = c.merchant_id, account_id = c.account_id, asset_id = c.asset_id, note = coalesce(c.note, t.note),
        source_category = c.source_category, event_id = c.now_event_id,
        kind = case when c.is_resorted or (t.kind <> 'spending' and c.kind <> 'spending') then c.kind else t.kind end,
        category_id = case when c.is_resorted then c.category_id else t.category_id end,
        plan_item_id = case when not c.is_resorted then t.plan_item_id end,
        sorted_by = case when not c.is_resorted then t.sorted_by when c.category_id is not null then 'source' end
      from changed c where t.id = c.id
      returning 1
    )
    select coalesce(jsonb_agg(jsonb_build_object('external_id', external_id, 'transaction_id', coalesce(same_id, new_id), 'is_new', same_id is null)), '[]') as links,
           (select coalesce(jsonb_agg(id), '[]') from changed where is_resorted) as resorted,
           (select count(*) from added)::int as added, (select count(*) from updated)::int as updated,
           count(same_id)::int as duplicates
    from placed`,
    [JSON.stringify(rows), spaceId, connection.id]);
  const became = new Map(links.map((link) => [link.external_id, link.transaction_id]));
  await saveRecords(db, spaceId, connection.id, "transaction",
    rows.map(({ external_id, payload }) => ({ external_id, payload, transaction_id: became.get(external_id) ?? null })));
  // The app saves everything it knows at once. Whatever it read before this is out of date now.
  const gone = batch.complete ? await removeMissing(db, connection.id, batch.transactions.map(({ id }) => id), batch.complete) : 0;
  if (counts.added + counts.updated + gone + moved.length > 0) await db.query("update plans set revision = revision + 1 where is_current");

  const result = { accounts: accounts.size, ...counts, removed: gone };
  await db.query("insert into imports (space_id, connection_id, counts) values ($1, $2, $3)", [
    spaceId, connection.id, JSON.stringify(result),
  ]);
  return { ...result, connectionId: connection.id, unsorted: [...links.flatMap((link) => (link.is_new ? [link.transaction_id] : [])), ...resorted] };
}

/** What the source had between two days and doesn't any more. Another source may still have it. */
async function removeMissing(db: Db, connectionId: string, present: string[], { since, until }: { since: string; until: string }): Promise<number> {
  const missing = await db.query<{ external_id: string; transaction_id: string }>(
    // Both sets contain only non-null identifiers. Avoid a nested join on
    // newly inserted rows before Postgres has statistics for the new space.
    `select external_id, transaction_id from source_records
     where connection_id = $1 and kind = 'transaction' and transaction_id is not null
       and external_id not in (select jsonb_array_elements_text($4::jsonb))
       and transaction_id not in (select id from transactions where on_date not between $2 and $3)`,
    [connectionId, since, until, JSON.stringify(present)]);
  await forgetTransactions(db, connectionId, missing);
  return missing.length;
}

/** Takes out what a source no longer has. Another source may still have it. */
export async function forgetTransactions(db: Db, connectionId: string, missing: { external_id: string; transaction_id: string }[]): Promise<void> {
  if (missing.length === 0) return;
  // The record goes too: one that points at nothing would mean the person removed it.
  await db.query("delete from source_records where connection_id = $1 and kind = 'transaction' and external_id = any($2::text[])",
    [connectionId, missing.map(({ external_id }) => external_id)]);
  await db.query(
    `delete from transactions t where t.id = any($1::uuid[]) and not exists (select 1 from source_records r where r.transaction_id = t.id)`,
    [missing.map(({ transaction_id }) => transaction_id)]);
}

/** Keeps what a source said, and what it became when that is given. */
export function saveRecords(
  db: Db, spaceId: string, connectionId: string, kind: "account" | "transaction" | "category" | "covered",
  rows: { external_id: string; payload?: unknown; account_id?: string | null; transaction_id?: string | null }[],
): Promise<unknown> {
  return insertRows(db, "source_records",
    { space_id: "uuid", connection_id: "uuid", kind: "text", external_id: "text", payload: "jsonb", account_id: "uuid", transaction_id: "uuid" },
    [...new Map(rows.map((row) => [row.external_id, row])).values()].map((row) => ({ ...row, space_id: spaceId, connection_id: connectionId, kind })),
    `on conflict (connection_id, kind, external_id) do update
       set payload = coalesce(excluded.payload, source_records.payload), last_seen_at = now(),
       account_id = coalesce(excluded.account_id, source_records.account_id),
       transaction_id = coalesce(excluded.transaction_id, source_records.transaction_id)
     -- Most of it is the same every time, and writing it again would only take up room.
     where (excluded.payload is not null and excluded.payload is distinct from source_records.payload)
        or (excluded.account_id is not null and excluded.account_id is distinct from source_records.account_id)
        or (excluded.transaction_id is not null and excluded.transaction_id is distinct from source_records.transaction_id)`);
}

/** Shared assets by key, adding the ones nobody has held before. */
export async function findAssets(database: Database, wanted: AssetRef[]): Promise<Map<string, string>> {
  const unique = [...new Map(wanted.map((asset) => [assetKey(asset), asset])).values()];
  const codes = unique.map(codeOf);
  return database.asSystem(async (db) => {
    const read = async () => {
      const rows = await db.query<{ scheme: string; code: string; asset_id: string }>(
        `select c.* from asset_codes c join jsonb_to_recordset($1::jsonb) as r(scheme text, code text)
           on r.scheme = c.scheme and r.code = c.code`, [JSON.stringify(codes)]);
      return new Map(rows.map(({ scheme, code, asset_id }) => [`${scheme}:${code}`, asset_id]));
    };
    let known = await read();
    // Coins used to be known only by ticker. The first to bring its id is the same one.
    const named = unique.flatMap((asset) =>
      asset.coinId && !known.has(assetKey(asset)) ? [{ code: asset.coinId, symbol: asset.symbol.toUpperCase() }] : []);
    if (named.length > 0) {
      await db.query(
        `insert into asset_codes (scheme, code, asset_id)
         select distinct on (c.asset_id) 'coingecko', n.code, c.asset_id from jsonb_to_recordset($1::jsonb) as n(code text, symbol text)
         join asset_codes c on c.scheme = 'crypto' and c.code = n.symbol
         where not exists (select 1 from asset_codes o where o.asset_id = c.asset_id and o.scheme = 'coingecko')
         on conflict do nothing`, [JSON.stringify(named)]);
      known = await read();
    }
    const added = unique.flatMap((asset, index) => {
      const { scheme, code } = codes[index];
      if (known.has(`${scheme}:${code}`)) return [];
      return [{
        id: crypto.randomUUID(), kind: asset.kind, symbol: asset.symbol.toUpperCase(), name: asset.name ?? asset.symbol.toUpperCase(), scheme, code,
        quote: asset.kind === "currency" ? "USD" : (asset.quote ?? "USD").toUpperCase(),
      }];
    });
    if (added.length > 0) {
      await insertRows(db, "assets", { id: "uuid", kind: "text", symbol: "text", name: "text", quote: "text" }, added, "on conflict do nothing");
      // Someone else may have added the same one this second; theirs stands.
      await insertRows(db, "asset_codes", { scheme: "text", code: "text", asset_id: "uuid" },
        added.map(({ id, scheme, code }) => ({ scheme, code, asset_id: id })), "on conflict do nothing");
    }
    return added.length > 0 ? read() : known;
  });
}

async function linkAccounts(db: Db, spaceId: string, connectionId: string, batch: ImportBatch) {
  const links = await db.query<{ external_id: string; account_id: string | null }>(
    "select external_id, account_id from source_records where connection_id = $1 and kind = 'account'", [connectionId]);
  const removed = new Set(links.flatMap((link) => (link.account_id ? [] : [link.external_id])));
  const known = new Map(links.flatMap((link) => (link.account_id ? [[link.external_id, link.account_id] as const] : [])));
  const added = batch.accounts.filter(({ id }) => !known.has(id) && !removed.has(id)).map((account) => ({ ...account, uuid: crypto.randomUUID() }));
  await insertRows(db, "accounts",
    { id: "uuid", space_id: "uuid", name: "text", institution: "text", kind: "text", closed_on: "date" },
    added.map(({ uuid, name, institution, kind, closedOn }) => ({
      id: uuid, space_id: spaceId, name, institution: institution ?? null, kind, closed_on: closedOn ?? null,
    })));
  added.forEach(({ id, uuid }) => known.set(id, uuid));
  await saveRecords(db, spaceId, connectionId, "account",
    batch.accounts.map(({ id, raw }) => ({ external_id: id, payload: raw, account_id: known.get(id) })));
  const accounts = new Map(batch.accounts.flatMap(({ id }) => (known.has(id) ? [[id, known.get(id)!] as const] : [])));
  return { accounts, removed };
}

/** Category ids by path, adding any that are new along with their parents. */
async function findCategories(db: Db, spaceId: string, paths: string[][]) {
  const rows = await db.query<{ id: string; parent_id: string | null; name: string }>(
    "select id, parent_id, name from categories order by is_archived desc");
  const byId = new Map(rows.map((row) => [row.id, row]));
  const pathOf = (row: (typeof rows)[number] | undefined): string[] =>
    row ? [...pathOf(byId.get(row.parent_id ?? "")), row.name] : [];
  const known = new Map(rows.map((row) => [pathOf(row).join("\n"), row.id]));
  const added: object[] = [];
  for (const path of paths) {
    path.forEach((name, index) => {
      const key = path.slice(0, index + 1).join("\n");
      if (known.has(key)) return;
      const id = crypto.randomUUID();
      known.set(key, id);
      added.push({ id, space_id: spaceId, name, parent_id: known.get(path.slice(0, index).join("\n")) ?? null, sort_order: known.size });
    });
  }
  await insertRows(db, "categories",
    { id: "uuid", space_id: "uuid", parent_id: "uuid", name: "text", sort_order: "int" }, added);
  return known;
}

async function findMerchants(db: Db, spaceId: string, labels: string[]) {
  const names = new Map(labels.filter(Boolean).map((label) => [merchantKey(label), label]));
  await insertRows(db, "merchants", { space_id: "uuid", key: "text", name: "text" },
    [...names].map(([key, name]) => ({ space_id: spaceId, key, name })), "on conflict do nothing");
  const rows = await db.query<{ id: string; key: string }>("select id, key from merchants");
  return new Map(rows.map(({ id, key }) => [key, id]));
}
