import { describe, expect, test } from "bun:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { createTokenCheck } from "@/backend/auth";

const HOME = "https://login.example";

async function createSigner() {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA");
  const key = { ...(await exportJWK(publicKey)), alg: "EdDSA" };
  const sign = ({ from = HOME, until = "15m" } = {}) =>
    new SignJWT({}).setProtectedHeader({ alg: "EdDSA" }).setSubject("person").setIssuer(from).setAudience(from)
      .setIssuedAt().setExpirationTime(until).sign(privateKey);
  return { key, sign };
}

describe("signed-in tokens", () => {
  test("gives the person's id for a good one", async () => {
    const { key, sign } = await createSigner();
    expect(await createTokenCheck(createLocalJWKSet({ keys: [key] }), HOME)(await sign())).toBe("person");
  });

  test("refuses any that is expired, changed, or from another login", async () => {
    const { key, sign } = await createSigner();
    const other = await createSigner();
    const check = createTokenCheck(createLocalJWKSet({ keys: [key] }), HOME);
    const good = await sign();
    const [head, , signature] = good.split(".");
    const changed = [head, btoa(JSON.stringify({ sub: "someone-else", iss: HOME, aud: HOME })), signature].join(".");
    for (const token of [await sign({ until: "-1m" }), await sign({ from: "https://preview.example" }), await other.sign(), changed, "junk"]) {
      expect(await check(token)).toBeNull();
    }
  });

  test("doesn't sign anyone out when the keys can't be reached", async () => {
    const { sign } = await createSigner();
    const check = createTokenCheck(async () => { throw new TypeError("fetch failed"); }, HOME);
    expect(check(await sign())).rejects.toThrow("fetch failed");
  });
});
