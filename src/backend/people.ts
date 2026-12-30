import type { Database } from "@/backend/db";
import { currency } from "@/backend/imports/batch";
import { findAssets } from "@/backend/imports/write";

/** Someone new gets a space of their own. Does nothing for someone already here. */
export async function addPerson(database: Database, userId: string): Promise<void> {
  const isNew = await database.asSystem(async (db) => {
    const added = await db.query("insert into profiles (id) values ($1) on conflict do nothing returning id", [userId]);
    if (added.length === 0) return false;
    await db.query("with space as (insert into spaces default values returning id) insert into members (space_id, user_id) select id, $1 from space", [userId]);
    return true;
  });
  if (isNew) await findAssets(database, [currency("CAD"), currency("USD")]);
}
