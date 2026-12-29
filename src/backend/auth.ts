import { betterAuth } from "better-auth";
import type { Pool } from "pg";

/**
 * Login, kept in our own Postgres next to everything else: no per-user bill and
 * nobody to ask for an export. Nothing else in the backend knows how someone signed
 * in, only their id, so swapping this out would touch this file and `server.ts`.
 */
export function createAuth(pool: Pool, { url, secret }: { url: string; secret: string }) {
  return betterAuth({
    database: pool,
    baseURL: url,
    secret,
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
    // Plain names like "account" would be confused with bank accounts.
    user: { modelName: "auth_users" },
    session: { modelName: "auth_sessions", expiresIn: 60 * 60 * 24 * 30 },
    account: { modelName: "auth_logins" },
    verification: { modelName: "auth_verifications" },
    advanced: { database: { generateId: "uuid" } },
  });
}
