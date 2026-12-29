import { PGlite, type PGliteOptions } from "@electric-sql/pglite";
import { BECOME_USER, DATE_TYPE, type Database } from "@/backend/db";

/** Real Postgres, compiled to run in a page or a test, with nothing to install. */
export async function createInPage(options: PGliteOptions = {}): Promise<Database> {
  const pg = await PGlite.create({
    ...options,
    parsers: { [DATE_TYPE]: (value: string) => value },
  });
  const transact: Database["asSystem"] = (work) =>
    pg.transaction((tx) =>
      work({ query: async (sql, params) => (await tx.query(sql, params)).rows as never }),
    );
  return {
    asSystem: transact,
    asUser: (userId, work) =>
      transact(async (db) => {
        await db.query(BECOME_USER, [userId]);
        return work(db);
      }),
    run: async (sql) => void (await pg.exec(sql)),
    close: () => pg.close(),
  };
}
