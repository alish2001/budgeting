import { readWithSavedKey } from "@/backend/imports/connection";
import { today, withUser } from "@/backend/server";
import { getVault } from "@/backend/vault";
import { LunchMoneyError } from "@/lib/lunch-money";

export const maxDuration = 60;

/** What the in-app importer would read, with the key that's saved. Stores nothing. */
export const GET = withUser(async ({ request, database, userId }) => {
  const since = new URL(request.url).searchParams.get("since") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || since > today()) return Response.json({ error: "Since when?" }, { status: 400 });
  const vault = getVault();
  try {
    const data = vault && (await readWithSavedKey(database, userId, vault, since, today()));
    return data ?? Response.json({ problem: "key" }, { status: 422 });
  } catch (error) {
    if (error instanceof LunchMoneyError) return Response.json({ problem: error.reason }, { status: 422 });
    throw error;
  }
});
