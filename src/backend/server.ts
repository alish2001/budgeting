import { Pool } from "pg";
import { createAuth } from "@/backend/auth";
import type { Database } from "@/backend/db";
import { createPostgres } from "@/backend/postgres";
import { findAssets } from "@/backend/imports/write";
import { currency } from "@/backend/imports/batch";

interface Server {
  database: Database;
  auth: ReturnType<typeof createAuth>;
}

let server: Server | null = null;

/**
 * Null unless a database is set up. Without one Oversight is what it always was:
 * an app that keeps everything on the device.
 */
export function getServer(): Server | null {
  const { DATABASE_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL = "http://localhost:3000" } = process.env;
  if (!DATABASE_URL) return null;
  if (!BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is missing");
  // Few connections: each running copy of the site keeps its own.
  const make = () => {
    const pool = new Pool({ connectionString: DATABASE_URL, max: 5, idleTimeoutMillis: 10_000 });
    return { database: createPostgres(pool), auth: createAuth(pool, { url: BETTER_AUTH_URL, secret: BETTER_AUTH_SECRET }) };
  };
  return (server ??= make());
}

/** The signed-in person's id, with a profile to hang their money on. */
async function whoIs({ auth, database }: Server, request: Request): Promise<string | null> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const { id } = session.user;
  const isNew = await database.asSystem((db) =>
    db.query("insert into profiles (id) values ($1) on conflict do nothing returning id", [id]));
  if (isNew.length > 0) await findAssets(database, [currency("CAD"), currency("USD")]);
  return id;
}

/** Wraps an API route: 404 without a database, 401 without a login. */
export function withUser(
  handle: (input: { request: Request; database: Database; userId: string; params: Record<string, string> }) => Promise<unknown>,
) {
  return async (request: Request, context: { params: Promise<Record<string, string>> }): Promise<Response> => {
    const current = getServer();
    if (!current) return Response.json({ error: "No database" }, { status: 404 });
    // A form on another site can send a cookie, but not JSON.
    if (request.method !== "GET" && !request.headers.get("content-type")?.startsWith("application/json")) {
      return Response.json({ error: "Send JSON" }, { status: 415 });
    }
    const userId = await whoIs(current, request);
    if (!userId) return Response.json({ error: "Not signed in" }, { status: 401 });
    const result = await handle({ request, database: current.database, userId, params: await context.params });
    return result instanceof Response ? result : Response.json(result ?? null, { headers: { "cache-control": "no-store" } });
  };
}

export const today = () => new Date().toISOString().slice(0, 10);
