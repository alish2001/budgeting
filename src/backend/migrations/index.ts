import type { Database } from "@/backend/db";
import init from "./0001_init.sql" with { type: "text" };
import reading from "./0002_reading.sql" with { type: "text" };
import privacy from "./0003_privacy.sql" with { type: "text" };
import login from "./0004_login.sql" with { type: "text" };
import loginTokens from "./0005_login_tokens.sql" with { type: "text" };
import keepInSync from "./0006_keep_in_sync.sql" with { type: "text" };
import tagAngles from "./0007_tag_angles.sql" with { type: "text" };
import assistant from "./0008_assistant.sql" with { type: "text" };
import transfers from "./0009_transfers.sql" with { type: "text" };
import startOver from "./0010_start_over.sql" with { type: "text" };
import assistantChanges from "./0011_assistant_changes.sql" with { type: "text" };
import realPast from "./0012_real_past.sql" with { type: "text" };
import banks from "./0013_banks.sql" with { type: "text" };

/** In order. Never edit one that has run anywhere that matters; add another. */
const MIGRATIONS: Record<string, string> = {
  "0001_init": init,
  "0002_reading": reading,
  "0003_privacy": privacy,
  "0004_login": login,
  "0005_login_tokens": loginTokens,
  "0006_keep_in_sync": keepInSync,
  "0007_tag_angles": tagAngles,
  "0008_assistant": assistant,
  "0009_transfers": transfers,
  "0010_start_over": startOver,
  "0011_assistant_changes": assistantChanges,
  "0012_real_past": realPast,
  "0013_banks": banks,
};

/** Brings a database up to date, and does nothing to one that already is. */
export async function migrate(database: Database): Promise<string[]> {
  await database.run(
    "create table if not exists schema_migrations (name text primary key, ran_at timestamptz not null default now())",
  );
  const done = await database.asSystem((db) =>
    db.query<{ name: string }>("select name from schema_migrations"),
  );
  const added = Object.keys(MIGRATIONS).filter((name) => !done.some((row) => row.name === name));
  for (const name of added) {
    // One transaction each, so a migration that fails leaves nothing behind.
    await database.run(
      `begin; ${MIGRATIONS[name]}; insert into schema_migrations (name) values ('${name}'); commit;`,
    );
  }
  return added;
}
