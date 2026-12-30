import { expect, test } from "bun:test";
import { Pool } from "pg";
import { createPostgres } from "@/backend/postgres";

test("losing an idle connection, as when Neon goes to sleep, doesn't take the server down", () => {
  const pool = new Pool();
  createPostgres(pool);
  expect(() => pool.emit("error", new Error("Connection terminated unexpectedly"), {} as never)).not.toThrow();
});
