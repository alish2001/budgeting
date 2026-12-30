import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encrypts the keys people save. The secret is only ever in the server's settings, so a
 * copy of the database is no use without it. `owner` is mixed in: what was sealed for one
 * connection can't be opened as another's.
 */
export interface Vault {
  seal(text: string, owner: string): string;
  /** Throws when it was changed, or sealed with another secret. */
  open(sealed: string, owner: string): string;
}

const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function createVault(secret: Buffer): Vault {
  if (secret.length !== 32) throw new Error("KEYS_SECRET has to be 32 bytes: openssl rand -base64 32");
  return {
    seal(text, owner) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", secret, iv).setAAD(Buffer.from(owner));
      const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
    },
    open(sealed, owner) {
      const [version, data] = sealed.split(".");
      if (version !== VERSION || !data) throw new Error("Not something this server sealed");
      const bytes = Buffer.from(data, "base64");
      const decipher = createDecipheriv("aes-256-gcm", secret, bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES })
        .setAAD(Buffer.from(owner))
        .setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
    },
  };
}

/** Null when this server has no secret, and then nobody is offered to save a key. */
export function getVault(): Vault | null {
  const { KEYS_SECRET, VERCEL_ENV, DATABASE_URL } = process.env;
  if (KEYS_SECRET) return createVault(Buffer.from(KEYS_SECRET, "base64"));
  // Each preview gets its own, so there's nothing to set up. A key that was saved on the
  // live site can't be opened there, even though previews copy its database.
  if (VERCEL_ENV === "preview" && DATABASE_URL) {
    return createVault(createHash("sha256").update(`keys:${DATABASE_URL}`).digest());
  }
  return null;
}
