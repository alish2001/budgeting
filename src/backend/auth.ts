import { createNeonAuth } from "@neon/auth/next/server";
import { betterAuth } from "better-auth";
import { jwt } from "better-auth/plugins";
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Pool } from "pg";

/**
 * Who someone is, and nothing else. The site signs in under `/api/auth`, gets a
 * short-lived token there, and sends that token with every other request. The rest of
 * the backend only checks the token, so it can be rewritten in any language, and login
 * can move, without either knowing about the other.
 */
export interface Login {
  /** Everything under `/api/auth`. */
  handle(request: Request): Promise<Response>;
  /** The person's id, or null for a token that is changed, expired or from elsewhere. */
  verify(token: string): Promise<string | null>;
  /** Where people are listed, for looking someone up by email from a terminal. */
  usersTable: string;
}

/** Any language has a library for this: a public key, an issuer and an audience. */
export function createTokenCheck(keys: JWTVerifyGetKey, issuer: string): Login["verify"] {
  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, keys, { issuer, audience: issuer, algorithms: ["EdDSA"] });
      return payload.sub ?? null;
    } catch (error) {
      // Not reaching the keys is our problem, not a reason to sign someone out.
      if (error instanceof Error && "code" in error && REFUSED.test(String(error.code))) return null;
      throw error;
    }
  };
}

const REFUSED = /^ERR_(JWT|JWS|JOSE_ALG|JWKS_NO_MATCHING_KEY)/;

/** Neon runs Better Auth and sends its emails. People live in our database, in `neon_auth`. */
export function createNeonLogin({ url, cookieSecret }: { url: string; cookieSecret: string }): Login {
  const { GET, POST } = createNeonAuth({ baseUrl: url, cookies: { secret: cookieSecret } }).handler();
  return {
    handle: (request) => {
      const path = new URL(request.url).pathname.replace(/^\/api\/auth\//, "").split("/");
      return (request.method === "GET" ? GET : POST)(request, { params: Promise.resolve({ path }) });
    },
    verify: createTokenCheck(createRemoteJWKSet(new URL(`${url}/.well-known/jwks.json`)), new URL(url).origin),
    usersTable: 'neon_auth."user"',
  };
}

/** The same Better Auth, run by us in any Postgres: for one computer, and the way out of Neon. */
export function createOwnLogin(pool: Pool, { url, secret }: { url: string; secret: string }): Login {
  const auth = betterAuth({
    database: pool,
    baseURL: url,
    secret,
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
    // Plain names like "account" would be confused with bank accounts.
    user: { modelName: "auth_users" },
    session: { modelName: "auth_sessions", expiresIn: 60 * 60 * 24 * 30 },
    account: { modelName: "auth_logins" },
    verification: { modelName: "auth_verifications" },
    plugins: [jwt({ schema: { jwks: { modelName: "auth_keys" } } })],
    advanced: { database: { generateId: "uuid" } },
  });
  return {
    handle: (request) => auth.handler(request),
    verify: async (token) => createTokenCheck(createLocalJWKSet(await auth.api.getJwks()), new URL(url).origin)(token),
    usersTable: "auth_users",
  };
}
