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
   * Runs `work` in one transaction that can only touch this person's rows.
   * The database enforces it, so a query that forgets a `where` leaks nothing.
   */
  asUser<Result>(userId: string, work: (db: Db) => Promise<Result>): Promise<Result>;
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
export const BECOME_USER =
  "select set_config('app.user_id', $1, true), set_config('role', 'oversight_app', true), set_config('jit', 'off', true)";

/** Dates stay "YYYY-MM-DD": a Date would move them a day in some time zones. */
export const DATE_TYPE = 1082;

/** Rows go in as one JSON parameter, which is fast and works on every driver. */
export function insertRows(
  db: Db,
  table: string,
  columns: Record<string, string>,
  rows: object[],
  onConflict = "",
): Promise<unknown> {
  if (rows.length === 0) return Promise.resolve();
  const names = Object.keys(columns).join(", ");
  const types = Object.entries(columns).map(([name, type]) => `${name} ${type}`).join(", ");
  return db.query(
    `insert into ${table} (${names}) select ${names} from jsonb_to_recordset($1::jsonb) as r(${types}) ${onConflict}`,
    [JSON.stringify(rows)],
  );
}
