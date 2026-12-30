import { getConnection, removeKey, saveKey } from "@/backend/imports/connection";
import { today, withUser } from "@/backend/server";
import { getVault } from "@/backend/vault";
import { isRecord } from "@/lib/budget-normalize";
import { LunchMoneyError } from "@/lib/lunch-money";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Whether a key is saved and when it was last used. Never the key. */
export const GET = withUser(({ database, userId }) => getConnection(database, userId, getVault()));

/** Tries a key and saves it, encrypted. `key: null` goes on with the saved one. Without `since`, it carries on from where the last one started. */
export const PUT = withUser(async ({ request, database, userId }) => {
  const vault = getVault();
  if (!vault) return Response.json({ error: "This server can’t keep keys" }, { status: 501 });
  const body: unknown = await request.json().catch(() => null);
  const key = !isRecord(body) ? "" : typeof body.key === "string" ? body.key.trim() : body.key === null ? null : "";
  const since = isRecord(body) && typeof body.since === "string" ? body.since : null;
  if (!isRecord(body) || (key !== null && !/^[\x21-\x7e]{1,500}$/.test(key)) || (since !== null && (!DAY.test(since) || since > today()))) {
    return Response.json({ error: "Not a key" }, { status: 400 });
  }
  const leftOut = Array.isArray(body.leftOut) ? body.leftOut.filter((id): id is string => typeof id === "string").slice(0, 500) : [];
  try {
    await saveKey(database, userId, vault, { key, since, leftOut });
  } catch (error) {
    if (error instanceof LunchMoneyError) return Response.json({ problem: error.reason }, { status: 422 });
    throw error;
  }
  return getConnection(database, userId, vault);
});

/** Forgets the key and keeps what it brought in. */
export const DELETE = withUser(async ({ database, userId }) => {
  await removeKey(database, userId);
  return getConnection(database, userId, getVault());
});
