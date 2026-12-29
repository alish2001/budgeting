import { insertRows, type Database, type Db } from "@/backend/db";
import type { AssetRef, ImportBatch } from "@/backend/imports/batch";
import { merchantKey } from "@/lib/spending";

export interface ImportCounts {
  accounts: number;
  added: number;
  updated: number;
  /** Already here from another source, such as a bank file. */
  duplicates: number;
}

const assetKey = ({ kind, symbol, market }: AssetRef) => `${market ?? kind}:${symbol.toUpperCase()}`;

/** Stores what a source brought in. Bringing the same thing in twice changes nothing. */
export async function writeBatch(
  database: Database,
  userId: string,
  batch: ImportBatch,
): Promise<ImportCounts> {
  const assets = await findAssets(database, [...batch.balances, ...batch.transactions].map(({ asset }) => asset));

  return database.asUser(userId, async (db, spaceId) => {
    const [connection] = await db.query<{ id: string }>(
      `insert into connections (space_id, source, external_id, last_synced_at) values ($1, $2, $3, now())
       on conflict (space_id, source, external_id) do update set last_synced_at = now() returning id`,
      [spaceId, batch.source, batch.login ?? ""],
    );
    const { accounts, removed } = await linkAccounts(db, spaceId, connection.id, batch);
    const categories = await findCategories(db, spaceId, batch.transactions.flatMap(({ category }) => (category ? [category] : [])));
    const merchants = await findMerchants(db, spaceId, batch.transactions.map(({ label }) => label));

    // Two readings of one day in one batch: the later one stands.
    const readings = new Map(batch.balances.map((row) => [`${row.account}|${assetKey(row.asset)}|${row.on}`, row]));
    await insertRows(db, "balances",
      { space_id: "uuid", account_id: "uuid", asset_id: "uuid", on_date: "date", units: "numeric", source: "text" },
      [...readings.values()].filter(({ account }) => !removed.has(account)).map((row) => ({
        space_id: spaceId, account_id: accounts.get(row.account), asset_id: assets.get(assetKey(row.asset)),
        on_date: row.on, units: row.units, source: batch.source,
      })),
      // What a person typed in outranks a feed.
      `on conflict (account_id, asset_id, on_date) do update
         set units = excluded.units, source = excluded.source, is_estimate = false
         where balances.source <> 'person'`);

    const rows = batch.transactions.filter(({ account }) => !removed.has(account)).map((row) => ({
      external_id: row.id, payload: row.raw ?? null,
      account_id: accounts.get(row.account), asset_id: assets.get(assetKey(row.asset)),
      on_date: row.on, units: row.units, kind: row.kind, label: row.label, unit_price: row.unitPrice ?? null,
      merchant_id: merchants.get(merchantKey(row.label)) ?? null,
      category_id: row.category ? (categories.get(row.category.join("\n")) ?? null) : null,
      source_category: row.category?.join(" › ") ?? null, note: row.note ?? null,
    }));
    const [{ links, ...counts }] = await db.query<{ links: { external_id: string; transaction_id: string }[]; added: number; updated: number; duplicates: number }>(`
      with incoming as (
        select * from jsonb_to_recordset($1::jsonb) as r(
          external_id text, payload jsonb, account_id uuid, asset_id uuid, on_date date, units numeric, kind text,
          label text, unit_price numeric, merchant_id uuid, category_id uuid, source_category text, note text)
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
        insert into transactions (id, space_id, account_id, asset_id, on_date, units, kind, label, unit_price,
                                  merchant_id, category_id, sorted_by, source_category, note)
        select new_id, $2, account_id, asset_id, on_date, units, kind, label, unit_price, merchant_id, category_id,
               case when category_id is not null then 'source' end, source_category, note
        from placed where same_id is null
        returning id
      ),
      updated as (
        -- The source may correct what happened, but not how the person sorted it.
        update transactions t set on_date = i.on_date, units = i.units, label = i.label, merchant_id = i.merchant_id
        from incoming i join source_records r on r.connection_id = $3 and r.kind = 'transaction' and r.external_id = i.external_id
        where t.space_id = $2 and t.id = r.transaction_id
          and (t.on_date, t.units, t.label) is distinct from (i.on_date, i.units, i.label)
        returning 1
      )
      select coalesce(jsonb_agg(jsonb_build_object('external_id', external_id, 'transaction_id', coalesce(same_id, new_id))), '[]') as links,
             (select count(*) from added)::int as added, (select count(*) from updated)::int as updated,
             count(same_id)::int as duplicates
      from placed`,
      [JSON.stringify(rows), spaceId, connection.id]);
    const became = new Map(links.map((link) => [link.external_id, link.transaction_id]));
    await saveRecords(db, spaceId, connection.id, "transaction",
      rows.map(({ external_id, payload }) => ({ external_id, payload, transaction_id: became.get(external_id) ?? null })));
    // The app saves everything it knows at once. Whatever it read before this is out of date now.
    if (counts.added + counts.updated > 0) await db.query("update plans set revision = revision + 1 where is_current");

    const result = { accounts: accounts.size, ...counts };
    await db.query("insert into imports (space_id, connection_id, counts) values ($1, $2, $3)", [
      spaceId, connection.id, JSON.stringify(result),
    ]);
    return result;
  });
}

/** Keeps what a source said, and what it became when that is given. */
export function saveRecords(
  db: Db, spaceId: string, connectionId: string, kind: "account" | "transaction",
  rows: { external_id: string; payload?: unknown; account_id?: string | null; transaction_id?: string | null }[],
): Promise<unknown> {
  return insertRows(db, "source_records",
    { space_id: "uuid", connection_id: "uuid", kind: "text", external_id: "text", payload: "jsonb", account_id: "uuid", transaction_id: "uuid" },
    [...new Map(rows.map((row) => [row.external_id, row])).values()].map((row) => ({ ...row, space_id: spaceId, connection_id: connectionId, kind })),
    `on conflict (connection_id, kind, external_id) do update
       set payload = coalesce(excluded.payload, source_records.payload), last_seen_at = now(),
       account_id = coalesce(excluded.account_id, source_records.account_id),
       transaction_id = coalesce(excluded.transaction_id, source_records.transaction_id)`);
}

/** Shared assets by key, adding the ones nobody has held before. */
export async function findAssets(database: Database, wanted: AssetRef[]): Promise<Map<string, string>> {
  const unique = [...new Map(wanted.map((asset) => [assetKey(asset), asset])).values()];
  const codes = unique.map((asset) => ({ scheme: asset.market ?? asset.kind, code: asset.symbol.toUpperCase() }));
  return database.asSystem(async (db) => {
    const read = async () => {
      const rows = await db.query<{ scheme: string; code: string; asset_id: string }>(
        `select c.* from asset_codes c join jsonb_to_recordset($1::jsonb) as r(scheme text, code text)
           on r.scheme = c.scheme and r.code = c.code`, [JSON.stringify(codes)]);
      return new Map(rows.map(({ scheme, code, asset_id }) => [`${scheme}:${code}`, asset_id]));
    };
    const known = await read();
    const added = unique.flatMap((asset, index) => {
      const { scheme, code } = codes[index];
      if (known.has(`${scheme}:${code}`)) return [];
      return [{
        id: crypto.randomUUID(), kind: asset.kind, symbol: code, name: asset.name ?? code, scheme, code,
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
