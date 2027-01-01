import type { Database } from "@/backend/db";
import { LUNCH_MONEY } from "@/backend/imports/lunch-money";
import { PLAID } from "@/backend/imports/plaid";
import { saveState } from "@/backend/plan-store";
import { createDefaultPlan } from "@/lib/budget-plan";

/**
 * Children before what they point at. A new table with a `space_id` belongs here too, unless
 * it goes with one of these or is about the person rather than their money; a test checks.
 */
const EMPTIED = [
  "source_records", "imports", "purchase_change_rows", "purchase_changes", "transactions", "plans", "saved_plans", "merchants", "tags", "tag_angles",
  "accounts", "categories", "app_ids", "own_prices",
];

/**
 * Empties a person's own space and leaves a blank plan. It all happens or none of it does.
 * The sign-in stays, and so does a saved Lunch Money key if they want it, unused until they import again.
 * Banks stay connected, and bring nothing until the person goes through their accounts again:
 * cutting them off couldn't be undone, and connecting one again can cost a place.
 */
export function startOver(database: Database, userId: string, { keepKey, today }: { keepKey: boolean; today: string }): Promise<void> {
  return database.asUser(userId, async (db, spaceId) => {
    // In the order a sync takes them. One that is running finishes first, and one that comes after finds this done.
    await db.query("select 1 from connections where space_id = $1 for update", [spaceId]);
    const [before] = await db.query<{ revision: number }>("select revision from plans where is_current for update");
    for (const table of EMPTIED) await db.query(`delete from ${table} where space_id = $1`, [spaceId]);
    await db.query("delete from assets where owner_id = $1", [spaceId]);
    await db.query("delete from connections where space_id = $1 and source <> $4 and not ($2 and source = $3)", [spaceId, keepKey, LUNCH_MONEY, PLAID]);
    await db.query("update connections set is_paused = true, last_synced_at = null, problem = null, cursor = null, is_catching_up = false where space_id = $1", [spaceId]);
    const revision = (before?.revision ?? 0) + 1;
    await db.query("insert into plans (space_id, revision, fresh_from) values ($1, $2, $2)", [spaceId, revision]);
    await saveState(db, spaceId, { currentPlan: createDefaultPlan() }, { revision, today });
  });
}
