import { deflate, inflate } from "pako";
import {
  BudgetPlan,
  SerializedBudget,
  SerializedBudgetV4,
} from "@/types/budget";
import {
  serializePlan,
  serializedV2ToV3,
  serializedV3ToV4,
  getSerializedPreview,
  type BudgetPreview,
} from "@/lib/budget-plan";
import { normalizeSerializedBudget } from "@/lib/budget-normalize";

/**
 * Serialize a plan to the compact v4 share format.
 * IDs are stripped since they are regenerated on import.
 */
export function serializeBudget(plan: BudgetPlan): SerializedBudgetV4 {
  return serializePlan(plan);
}

/**
 * Encode a plan to a URL-safe string (gzip + base64url).
 */
export function encodeBudget(plan: BudgetPlan): string {
  const serialized = serializeBudget(plan);
  const json = JSON.stringify(serialized);

  const compressed = deflate(json);

  const base64 = btoa(String.fromCharCode(...compressed))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  return base64;
}

function looksLikeV2(value: unknown): value is SerializedBudget {
  return (
    typeof value === "object" &&
    value !== null &&
    "items" in value &&
    typeof (value as { items: unknown }).items === "object"
  );
}

/**
 * Decode a shared budget code into the v4 serialized format.
 * Accepts legacy v2 and v3 payloads as well as v4 payloads.
 */
export function decodeBudget(code: string): SerializedBudgetV4 | null {
  try {
    let base64 = extractBudgetCode(code).replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4 !== 0) {
      base64 += "=";
    }

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const decompressed = inflate(bytes, { toText: true });
    const parsed = JSON.parse(decompressed);

    if (parsed && parsed.version === 4 && Array.isArray(parsed.categories)) {
      return normalizeSerializedBudget(parsed);
    }

    if (parsed && parsed.version === 3 && Array.isArray(parsed.categories)) {
      return normalizeSerializedBudget(parsed);
    }

    if (looksLikeV2(parsed)) {
      return normalizeSerializedBudget(
        serializedV3ToV4(serializedV2ToV3(parsed as SerializedBudget)),
      );
    }

    return null;
  } catch {
    // Expected while someone is still typing or pasting a code.
    return null;
  }
}

/**
 * Generate a shareable URL. The plan lives in the #fragment, which browsers
 * never send to a server, so sharing a budget doesn't put it in any log.
 */
export function generateShareUrl(plan: BudgetPlan): string {
  const code = encodeBudget(plan);
  const baseUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/`
      : "https://oversight.finance/";

  return `${baseUrl}#budget=${code}`;
}

/** Accept a bare code or any share link, old (?budget=) or new (#budget=). */
export function extractBudgetCode(text: string): string {
  const match = text.match(/[?#&]budget=([\w-]+)/);
  return match ? match[1] : text.trim();
}

export function getBudgetCodeFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const { hash, search } = window.location;
  return (
    new URLSearchParams(hash.replace(/^#/, "")).get("budget") ??
    new URLSearchParams(search).get("budget")
  );
}

export function clearBudgetFromUrl(): void {
  if (typeof window === "undefined" || getBudgetCodeFromUrl() === null) return;
  const url = new URL(window.location.href);
  url.searchParams.delete("budget");
  url.hash = "";
  window.history.replaceState(null, "", url.pathname + url.search);
}

/** Remove a shared plan from a URL before it is reported to analytics. */
export function redactBudgetFromUrl(rawUrl: string): string {
  return rawUrl.replace(/([?&])budget=[^&#]*&?/, "$1").replace(/#.*$/, "").replace(/[?&]$/, "");
}

export function getBudgetPreview(data: SerializedBudgetV4): BudgetPreview {
  return getSerializedPreview(data);
}
