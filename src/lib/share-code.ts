import { deflate, inflate } from "pako";

/** Pack a value into text that is safe in a URL (compressed, base64url). */
export function toShareCode(value: unknown): string {
  return btoa(String.fromCharCode(...deflate(JSON.stringify(value))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Unpack one. Throws on anything cut off, and the result still needs checking. */
export function fromShareCode(code: string): unknown {
  const binary = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return JSON.parse(inflate(bytes, { toText: true }));
}

/** Where a link's code goes: after the #, which browsers never send to a server. */
export function toShareUrl(kind: "budget" | "lab", code: string): string {
  const origin = typeof window === "undefined" ? "https://oversight.finance" : window.location.origin;
  return `${origin}/#${kind}=${code}`;
}
