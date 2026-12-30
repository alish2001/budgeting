import { callApi } from "@/lib/api";
import { isDeviceForgotten } from "@/lib/device";

const path = "/api/state/recovery";

// Content addressing makes retries safe, including after closing a tab halfway through.
export async function preserveBrowser(data: string, revision?: number) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data));
  const snapshot = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  const chunks: string[] = [];
  for (let i = 0; i < data.length;) {
    let end = i + 128000;
    if (/[\uD800-\uDBFF]/.test(data.charAt(end - 1))) end--;
    chunks.push(data.slice(i, end));
    i = end;
  }
  for (const [part, payload] of chunks.entries()) {
    if (isDeviceForgotten()) throw new Error("Account changed");
    const response = await callApi(path, { method: "POST", body: { snapshot, part, parts: chunks.length, payload, revision } });
    if (!response.ok) return response;
    const saved = await response.json();
    if (saved.snapshot !== snapshot || saved.part !== part) throw new Error("Recovery copy incomplete");
  }
}

export async function browserCopies() {
  const list = await callApi(path);
  if (!list.ok) throw new Error("Could not read recovery copies");
  const copies = [];
  for (const { snapshot, parts } of await list.json()) {
    let data = "";
    for (let part = 0; part < parts; part++) {
      const response = await callApi(path + "?snapshot=" + snapshot + "&part=" + part);
      if (!response.ok) throw new Error("Incomplete recovery copy");
      data += (await response.json()).payload;
    }
    copies.push(JSON.parse(data));
  }
  return copies;
}
