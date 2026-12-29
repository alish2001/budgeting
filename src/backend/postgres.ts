import { Pool, types, type PoolClient } from "pg";
import { DATE_TYPE, workAs, type Database, type Db } from "@/backend/db";

types.setTypeParser(DATE_TYPE, (value) => value);

function toDb(client: PoolClient): Db {
  return {
    query: async (sql, params) => (await client.query(sql, params)).rows,
  };
}

/** A Postgres server, wherever it runs: the address is the only thing that changes. */
export function createPostgres(pool: Pool): Database {
  async function transact<Result>(work: (db: Db) => Promise<Result>): Promise<Result> {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const result = await work(toDb(client));
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    asSystem: transact,
    asUser: (userId, work, spaceId) => transact((db) => workAs(db, userId, work, spaceId)),
    run: async (sql) => void (await pool.query(sql)),
    close: () => pool.end(),
  };
}
