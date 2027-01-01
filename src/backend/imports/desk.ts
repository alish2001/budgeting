import { BadPlaces, type Desk } from "@/backend/imports/banks";
import { PlaidError, readPlaidSettings } from "@/backend/imports/plaid";
import type { Database } from "@/backend/db";
import { getServer, withUser } from "@/backend/server";
import { getVault } from "@/backend/vault";

/** Its password is in the public code, so anyone could see a real bank connected to it. */
const DEMO_EMAIL = "demo@example.com";

async function isDemo(database: Database, userId: string): Promise<boolean> {
  const { usersTable } = getServer()!.login;
  const rows = await database.asSystem((db) => db.query(`select 1 from ${usersTable} where id::text = $1 and lower(email) = $2`, [userId, DEMO_EMAIL]));
  return rows.length > 0;
}

/** Null where banks can't be connected: no Plaid keys, nothing to encrypt tokens with, or the demo login with real banks. */
async function openDesk(database: Database, userId: string): Promise<Desk | null> {
  const plaid = readPlaidSettings();
  const vault = getVault();
  if (!plaid || !vault || (!plaid.isTest && (await isDemo(database, userId)))) return null;
  return { database, plaid, vault };
}

type Handle = (input: { request: Request; desk: Desk; userId: string; params: Record<string, string> }) => Promise<unknown>;

/** Wraps a route about banks: what went wrong at Plaid or the bank is a 422 with a `problem`. */
export const withDesk = (handle: Handle, without: () => unknown = () => Response.json({ error: "No banks here" }, { status: 404 })) =>
  withUser(async ({ request, database, userId, params }) => {
    const desk = await openDesk(database, userId);
    if (!desk) return without();
    try {
      return await handle({ request, desk, userId, params });
    } catch (error) {
      if (error instanceof PlaidError) return Response.json({ problem: error.reason }, { status: 422 });
      if (error instanceof BadPlaces) return Response.json({ error: error.message }, { status: 400 });
      throw error;
    }
  });
