import { createHash } from "node:crypto";
import { Pool } from "pg";
import { createNeonLogin, createOwnLogin, type Login } from "@/backend/auth";
import type { Database } from "@/backend/db";
import { createPostgres } from "@/backend/postgres";
import { addPerson } from "@/backend/people";
import { HAS_BACKEND } from "@/lib/has-backend";

interface Server {
  database: Database;
  login: Login;
}

let server: Server | null = null;

/**
 * Null unless a database is set up. Without one Oversight is what it always was:
 * an app that keeps everything on the device.
 */
export function getServer(): Server | null {
  const { DATABASE_URL } = process.env;
  if (!HAS_BACKEND || !DATABASE_URL) return null;
  // Few connections: each running copy of the site keeps its own.
  const make = () => {
    const pool = new Pool({ connectionString: DATABASE_URL, max: 5, idleTimeoutMillis: 10_000 });
    return { database: createPostgres(pool), login: createLogin(pool, DATABASE_URL) };
  };
  return (server ??= make());
}

/** Neon's login where there is one, ours everywhere else. */
export function createLogin(pool: Pool, databaseUrl: string): Login {
  const { NEON_AUTH_BASE_URL, NEON_AUTH_COOKIE_SECRET, BETTER_AUTH_SECRET, BETTER_AUTH_URL = "http://localhost:3000" } = process.env;
  if (NEON_AUTH_BASE_URL) {
    // It only signs a short copy of the session for the browser, never what we trust, so
    // the database's own address (which holds a password) is secret enough to make one.
    const cookieSecret = NEON_AUTH_COOKIE_SECRET ?? createHash("sha256").update(`cookies:${databaseUrl}`).digest("hex");
    return createNeonLogin({ url: NEON_AUTH_BASE_URL, cookieSecret });
  }
  if (!BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is missing");
  return createOwnLogin(pool, { url: BETTER_AUTH_URL, secret: BETTER_AUTH_SECRET });
}

/** The signed-in person's id, with a profile to hang their money on. */
async function whoIs({ login, database }: Server, request: Request): Promise<string | null> {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  const id = token && (await login.verify(token));
  if (!id) return null;
  await addPerson(database, id);
  return id;
}

/** Wraps an API route: 404 without a database, 401 without a login. */
export function withUser(
  handle: (input: { request: Request; database: Database; userId: string; params: Record<string, string> }) => Promise<unknown>,
) {
  return async (request: Request, context: { params: Promise<Record<string, string>> }): Promise<Response> => {
    const current = getServer();
    if (!current) return Response.json({ error: "No database" }, { status: 404 });
    const userId = await whoIs(current, request);
    if (!userId) return Response.json({ error: "Not signed in" }, { status: 401 });
    const result = await handle({ request, database: current.database, userId, params: await context.params });
    return result instanceof Response ? result : Response.json(result ?? null, { headers: { "cache-control": "no-store" } });
  };
}

export const today = () => new Date().toISOString().slice(0, 10);
