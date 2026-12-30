import { getConnection, sync } from "@/backend/imports/connection";
import { today, withUser } from "@/backend/server";
import { getVault } from "@/backend/vault";

/** Years of purchases can take a while the first time. */
export const maxDuration = 60;

/** Reads Lunch Money with the saved key and makes the database match. */
export const POST = withUser(async ({ request, database, userId }) => {
  const vault = getVault();
  const result = vault && (await sync(database, userId, vault, today(), undefined, new URL(request.url).searchParams.get("full") === "1"));
  return { ...(await getConnection(database, userId, vault)), counts: result && "counts" in result ? result.counts : null };
});
