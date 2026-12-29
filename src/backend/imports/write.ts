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

const assetKey = ({ kind, symbol }: Pick<AssetRef, "kind" | "symbol">) => `${kind}:${symbol.toUpperCase()}`;

/** Stores what a source brought in. Bringing the same thing in twice changes nothing. */
export async function writeBatch(
  database: Database,
  userId: string,
  batch: ImportBatch,
): Promise<ImportCounts> {
  const assets = await findAssets(database, [...batch.balances, ...batch.transactions].map(({ asset }) => asset));

  return database.asUser(userId, async (db) => {
    const [connection] = await db.query<{ id: string }>(
      `insert into connections (user_id, source, last_synced_at) values ($1, $2, now())
       on conflict (user_id, source) do update set last_synced_at = now() returning id`,
      [userId, batch.source],
    );
    const accounts = await linkAccounts(db, userId, connection.id, batch);
    const categories = await findCategories(db, userId, batch.transactions.flatMap(({ category }) => (category ? [category] : [])));
    const merchants = await findMerchants(db, userId, batch.transactions.map(({ label }) => label));

    // Two readings of one day in one batch: the later one stands.
    const readings = new Map(batch.balances.map((row) => [`${row.account}|${assetKey(row.asset)}|${row.on}`, row]));
    await insertRows(db, "balances",
      { user_id: "uuid", account_id: "uuid", asset_id: "uuid", on_date: "date", units: "numeric", source: "text" },
      [...readings.values()].map((row) => ({
        user_id: userId, account_id: accounts.get(row.account), asset_id: assets.get(assetKey(row.asset)),
        on_date: row.on, units: row.units, source: batch.source,
      })),
      // What a person typed in outranks a feed.
      `on conflict (account_id, asset_id, on_date) do update
         set units = excluded.units, source = excluded.source, is_estimate = false
         where balances.source <> 'person'`);

    const rows = batch.transactions.map((row) => ({
      user_id: userId, account_id: accounts.get(row.account), asset_id: assets.get(assetKey(row.asset)),
      on_date: row.on, units: row.units, kind: row.kind, label: row.label, unit_price: row.unitPrice ?? null,
      merchant_id: merchants.get(merchantKey(row.label)) ?? null,
      category_id: row.category ? (categories.get(row.category.join("\n")) ?? null) : null,
      note: row.note ?? null, source: batch.source, external_id: row.id,
    }));
    const [counts] = await db.query<{ added: number; updated: number; duplicates: number }>(`
      with incoming as (
        select * from jsonb_to_recordset($1::jsonb) as r(
          user_id uuid, account_id uuid, asset_id uuid, on_date date, units numeric, kind text, label text,
          unit_price numeric, merchant_id uuid, category_id uuid, note text, source text, external_id text)
      ),
      fresh as (
        -- Two coffees on one day are both real; only as many as are here already are repeats.
        select i.*, row_number() over (partition by account_id, on_date, units order by external_id) as nth
        from incoming i
        where not exists (
          select 1 from transactions t
          where t.user_id = i.user_id and t.source = i.source and t.external_id = i.external_id)
      ),
      elsewhere as (
        select account_id, on_date, units, count(*) as seen from transactions
        where user_id = $2 and source <> $3
          -- Only sources with ids of their own; typed ones are the person's business.
          and external_id is not null
        group by 1, 2, 3
      ),
      added as (
        insert into transactions (user_id, account_id, asset_id, on_date, units, kind, label, unit_price,
                                  merchant_id, category_id, note, source, external_id)
        select f.user_id, f.account_id, f.asset_id, f.on_date, f.units, f.kind, f.label, f.unit_price,
               f.merchant_id, f.category_id, f.note, f.source, f.external_id
        from fresh f left join elsewhere e using (account_id, on_date, units)
        where f.nth > coalesce(e.seen, 0)
        returning 1
      ),
      updated as (
        -- The source may correct what happened, but not how the person sorted it.
        update transactions t set on_date = i.on_date, units = i.units, label = i.label, merchant_id = i.merchant_id
        from incoming i
        where t.user_id = i.user_id and t.source = i.source and t.external_id = i.external_id
          and (t.on_date, t.units, t.label) is distinct from (i.on_date, i.units, i.label)
        returning 1
      )
      select (select count(*) from added)::int as added, (select count(*) from updated)::int as updated,
             (select count(*) from fresh)::int - (select count(*) from added)::int as duplicates`,
      [JSON.stringify(rows), userId, batch.source]);

    const result = { accounts: accounts.size, ...counts };
    await db.query("insert into imports (user_id, connection_id, counts) values ($1, $2, $3)", [
      userId, connection.id, JSON.stringify(result),
    ]);
    return result;
  });
}

/** Shared assets by key, adding the ones nobody has held before. */
export async function findAssets(database: Database, wanted: AssetRef[]): Promise<Map<string, string>> {
  const unique = new Map(wanted.map((asset) => [assetKey(asset), asset]));
  return database.asSystem(async (db) => {
    await insertRows(db, "assets", { kind: "text", symbol: "text", name: "text", quote: "text" },
      [...unique.values()].map(({ kind, symbol, name, quote }) => ({
        kind, symbol: symbol.toUpperCase(), name: name ?? symbol.toUpperCase(),
        quote: kind === "currency" ? "USD" : (quote ?? "USD").toUpperCase(),
      })),
      "on conflict do nothing");
    const rows = await db.query<{ id: string; kind: string; symbol: string }>(
      "select id, kind, symbol from assets where owner_id is null and symbol in (select jsonb_array_elements_text($1::jsonb))",
      [JSON.stringify([...unique.values()].map(({ symbol }) => symbol.toUpperCase()))],
    );
    return new Map(rows.map((row) => [assetKey(row as AssetRef), row.id]));
  });
}

async function linkAccounts(db: Db, userId: string, connectionId: string, batch: ImportBatch) {
  const links = await db.query<{ external_id: string; account_id: string }>(
    "select external_id, account_id from account_links where connection_id = $1", [connectionId]);
  const known = new Map(links.map((link) => [link.external_id, link.account_id]));
  const added = batch.accounts.filter(({ id }) => !known.has(id)).map((account) => ({ ...account, uuid: crypto.randomUUID() }));
  await insertRows(db, "accounts",
    { id: "uuid", user_id: "uuid", name: "text", institution: "text", kind: "text", closed_on: "date" },
    added.map(({ uuid, name, institution, kind, closedOn }) => ({
      id: uuid, user_id: userId, name, institution: institution ?? null, kind, closed_on: closedOn ?? null,
    })));
  await insertRows(db, "account_links",
    { user_id: "uuid", connection_id: "uuid", external_id: "text", account_id: "uuid" },
    added.map(({ id, uuid }) => ({ user_id: userId, connection_id: connectionId, external_id: id, account_id: uuid })));
  added.forEach(({ id, uuid }) => known.set(id, uuid));
  return new Map(batch.accounts.map(({ id }) => [id, known.get(id)!]));
}

/** Category ids by path, adding any that are new along with their parents. */
async function findCategories(db: Db, userId: string, paths: string[][]) {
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
      added.push({ id, user_id: userId, name, parent_id: known.get(path.slice(0, index).join("\n")) ?? null, sort_order: known.size });
    });
  }
  await insertRows(db, "categories",
    { id: "uuid", user_id: "uuid", parent_id: "uuid", name: "text", sort_order: "int" }, added);
  return known;
}

async function findMerchants(db: Db, userId: string, labels: string[]) {
  const names = new Map(labels.filter(Boolean).map((label) => [merchantKey(label), label]));
  await insertRows(db, "merchants", { user_id: "uuid", key: "text", name: "text" },
    [...names].map(([key, name]) => ({ user_id: userId, key, name })), "on conflict do nothing");
  const rows = await db.query<{ id: string; key: string }>("select id, key from merchants");
  return new Map(rows.map(({ id, key }) => [key, id]));
}
