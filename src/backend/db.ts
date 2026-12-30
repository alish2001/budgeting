/**
 * The only thing the rest of the backend knows about a database. Two things
 * provide one: a Postgres server (`postgres.ts`) and Postgres running inside the
 * page (`in-page.ts`), so the same SQL serves the real app and the preview.
 */
export interface Db {
  query<Row = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<Row[]>;
}

export interface Database {
  /**
   * Runs `work` in one transaction that can only touch rows in one of this person's
   * spaces: `spaceId`, or their own. The database checks that they belong to it, so
   * a query that forgets a `where` leaks nothing.
   */
  asUser<Result>(userId: string, work: (db: Db, spaceId: string) => Promise<Result>, spaceId?: string): Promise<Result>;
  /** For what no one person owns: shared assets, market prices, migrations. */
  asSystem<Result>(work: (db: Db) => Promise<Result>): Promise<Result>;
  /** Several statements at once, without parameters. */
  run(sql: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * Local to the transaction, so a pooled connection never carries it to someone else.
 * Compiling queries first (`jit`) is for huge ones: it doubled the time net worth takes.
 */
const BECOME_USER = `select set_config('app.user_id', $1, true), set_config('app.space_id', $2, true),
  set_config('role', 'oversight_app', true), set_config('jit', 'off', true)`;

export async function workAs<Result>(
  db: Db, userId: string, work: (db: Db, spaceId: string) => Promise<Result>, spaceId = "",
): Promise<Result> {
  await db.query(BECOME_USER, [userId, spaceId]);
  const [{ id }] = await db.query<{ id: string | null }>("select app_space() as id");
  if (!id) throw new Error("Not a member of that space");
  return work(db, id);
}

/** Dates stay "YYYY-MM-DD": a Date would move them a day in some time zones. */
export const DATE_TYPE = 1082;

/** Rows go in as one JSON parameter, which is fast and works on every driver. */
export function insertRows<Row = Record<string, unknown>>(
  db: Db,
  table: string,
  columns: Record<string, string>,
  rows: object[],
  onConflict = "",
): Promise<Row[]> {
  if (rows.length === 0) return Promise.resolve([]);
  const names = Object.keys(columns).join(", ");
  const types = Object.entries(columns).map(([name, type]) => `${name} ${type}`).join(", ");
  return db.query(
    `insert into ${table} (${names}) select ${names} from jsonb_to_recordset($1::jsonb) as r(${types}) ${onConflict}`,
    [JSON.stringify(rows)],
  );
}
