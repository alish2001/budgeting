import type { Db } from "@/backend/db";
import type { ImportBatch } from "@/backend/imports/batch";
import { forgetTransactions, saveRecords } from "@/backend/imports/write";
import { findTwins } from "@/lib/spending";

/** Telling when a purchase from one source is one that another source brought already. */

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

/** Every purchase this source has nothing to do with yet, but for parts of one. */
const listOthers = (db: Db, connectionId: string) => db.query<Elsewhere>(
    `with fed as (select distinct account_id from source_records where kind = 'account' and account_id is not null)
     select t.id, t.on_date as date, t.label, -coalesce(t.base_units, t.units)::float8 as amount, t.account_id as account,
            ac.kind <> 'untracked' and t.account_id in (select account_id from fed) as is_fed,
            exists (select 1 from source_records r where r.space_id = t.space_id and r.transaction_id = t.id) as is_sourced
     from transactions t join assets a on a.id = t.asset_id join accounts ac on ac.id = t.account_id
     where a.kind = 'currency' and t.kind not in ('trade', 'opening')
       and not exists (select 1 from source_records r where r.space_id = t.space_id and r.transaction_id = t.id
                         and (r.connection_id = $1 or r.payload->>'split_parent_id' is not null))`, [connectionId]);

/**
 * Purchases that are here already from somewhere else. Where `isKnownPlace` says an account
 * is surely the right one, the same amount in another account that has a source of its own
 * is another purchase.
 */
export async function findElsewhere(
  db: Db, connectionId: string, fresh: ImportBatch["transactions"], isKnownPlace: (place: { isShared: boolean }) => boolean,
): Promise<{ row: ImportBatch["transactions"][number]; other: Elsewhere }[]> {
  if (fresh.length === 0) return [];
  const others = await listOthers(db, connectionId);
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
  for (const [place, all] of Map.groupBy(fresh, (row) => surePlace(row.account))) {
    // A statement never lists a part of a purchase. The whole of it is looked for in `coverLines`.
    const rows = place === null ? all : all.filter(({ isPart }) => !isPart);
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

/** The same for lines that are here already, in the place they turned out to belong. */
export async function findTwinsIn<Line extends { id: string; date: string; label: string; amount: number; place: string }>(
  db: Db, connectionId: string, lines: Line[],
): Promise<{ line: Line; twin: string }[]> {
  if (lines.length === 0) return [];
  const others = Map.groupBy(await listOthers(db, connectionId), ({ account }) => account);
  return [...Map.groupBy(lines, ({ place }) => place)].flatMap(([place, rows]) =>
    [...findTwins(rows, others.get(place) ?? [])].map(([line, twin]) => ({ line: line as Line, twin: twin.id })));
}

/**
 * Where a line on a bank statement is counted as something else: a purchase that was split
 * into parts, or a few that were folded into one. `key` names the line it stands for.
 */
interface Whole {
  key: string;
  date: string;
  label: string;
  amount: number;
  account: string;
}

/** The lines that other sources count in another shape, and that nothing from this one was matched to yet. */
const listWholes = (db: Db, connectionId: string) => db.query<Whole>(
  `with wholes as (
     select r.connection_id || ':' || (r.payload->>'split_parent_id') as key, min(t.on_date) as date, string_agg(distinct t.label, ' ') as label,
            round(sum(-coalesce(t.base_units, t.units)), 2)::float8 as amount, t.account_id as account
     from source_records r join transactions t on t.id = r.transaction_id
     where r.kind = 'transaction' and r.connection_id <> $1 and r.payload->>'split_parent_id' is not null
     group by r.connection_id, r.payload->>'split_parent_id', t.account_id
     union all
     select r.connection_id || ':' || (p.part->>'id'), (p.part->>'date')::date, p.part->>'label', (p.part->>'amount')::float8, a.account_id
     from source_records r
     cross join lateral jsonb_array_elements(case when jsonb_typeof(r.payload->'parts') = 'array' then r.payload->'parts' else '[]' end) as p(part)
     join source_records a on a.connection_id = r.connection_id and a.kind = 'account' and a.external_id = p.part->>'account' and a.account_id is not null
     where r.kind = 'transaction' and r.connection_id <> $1 and r.transaction_id is not null
   )
   select * from wholes w where not exists (
     select 1 from source_records c where c.connection_id = $1 and c.kind = 'covered' and c.payload->>'by' = w.key)`, [connectionId]);

/** Of these purchases, the ones a bank's line was counted as in another shape: no longer split, or out of their group. */
export const findWholeAgain = async (db: Db, sourceId: string, ids: string[]) => new Set((await db.query<{ id: string }>(
  `select i.id from jsonb_array_elements_text($2::jsonb) as i(id)
   where exists (select 1 from source_records c where c.kind = 'covered' and c.payload->>'by' = $1::text || ':' || i.id)`,
  [sourceId, JSON.stringify(ids)])).map(({ id }) => id));

/** Those are the same as the bank's own line again. */
export async function uncoverLines(db: Db, sourceId: string, ids: string[]) {
  if (ids.length === 0) return;
  await db.query(
    `insert into source_records (space_id, connection_id, kind, external_id, payload, transaction_id)
     select c.space_id, c.connection_id, 'transaction', c.external_id, c.payload->'raw', r.transaction_id
     from jsonb_array_elements_text($2::jsonb) as i(id)
     join source_records c on c.kind = 'covered' and c.payload->>'by' = $1::text || ':' || i.id
     join source_records r on r.connection_id = $1::uuid and r.kind = 'transaction' and r.external_id = i.id
     on conflict do nothing`, [sourceId, JSON.stringify(ids)]);
  await db.query(
    "delete from source_records where kind = 'covered' and payload->>'by' in (select $1::text || ':' || id from jsonb_array_elements_text($2::jsonb) as i(id))",
    [sourceId, JSON.stringify(ids)]);
}

/** Which of these statement lines are counted in another shape. They stay out from then on, as `covered`. */
export async function findCovered(
  db: Db, spaceId: string, connectionId: string, lines: { id: string; date: string; label: string; amount: number; place: string; raw: unknown }[],
): Promise<Set<string>> {
  if (lines.length === 0) return new Set();
  const wholes = Map.groupBy(await listWholes(db, connectionId), ({ account }) => account);
  const covered: { external_id: string; payload: unknown }[] = [];
  for (const [place, rows] of Map.groupBy(lines, (line) => line.place)) {
    const known = (wholes.get(place) ?? []).map((whole) => ({ ...whole, id: whole.key }));
    for (const [line, whole] of findTwins(rows, known)) {
      const { id, raw } = line as (typeof lines)[number];
      covered.push({ external_id: id, payload: { by: whole.id, raw } });
    }
  }
  await saveRecords(db, spaceId, connectionId, "covered", covered);
  return new Set(covered.map(({ external_id }) => external_id));
}

/**
 * After a source split or grouped purchases: what the banks brought for the same lines
 * goes, as the parts or the group count them. Says whether anything went.
 */
export async function coverLines(db: Db, spaceId: string, sourceId: string): Promise<boolean> {
  const lines = await db.query<{ connection_id: string; id: string; transaction_id: string; date: string; label: string; amount: number; place: string; raw: unknown }>(
    `select r.connection_id, r.external_id as id, t.id as transaction_id, t.on_date as date, t.label,
            -coalesce(t.base_units, t.units)::float8 as amount, t.account_id as place, r.payload as raw
     from source_records r join connections c on c.id = r.connection_id join transactions t on t.id = r.transaction_id
     where r.kind = 'transaction' and r.connection_id <> $1 and c.source = 'plaid'
       and not exists (select 1 from source_records o where o.space_id = r.space_id and o.transaction_id = t.id and o.connection_id <> r.connection_id)
       and exists (select 1 from source_records a where a.connection_id = $1 and a.kind = 'account' and a.account_id = t.account_id)
       and exists (select 1 from source_records s where s.connection_id = $1 and s.kind = 'transaction'
                     and (s.payload->>'split_parent_id' is not null or s.payload->'parts' is not null))`, [sourceId]);
  let hasChanged = false;
  for (const [connectionId, rows] of Map.groupBy(lines, (line) => line.connection_id)) {
    const covered = await findCovered(db, spaceId, connectionId, rows);
    if (covered.size === 0) continue;
    hasChanged = true;
    await forgetTransactions(db, connectionId, rows.filter(({ id }) => covered.has(id)).map(({ id, transaction_id }) => ({ external_id: id, transaction_id })));
  }
  return hasChanged;
}
