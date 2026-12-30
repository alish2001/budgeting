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
import { fromShareCode, toShareCode, toShareUrl } from "@/lib/share-code";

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
  return toShareCode(serializeBudget(plan));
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
    const parsed = fromShareCode(extractBudgetCode(code)) as {
      version?: number;
      categories?: unknown;
    } | null;

    if (parsed && parsed.version === 4 && Array.isArray(parsed.categories)) {
      return normalizeSerializedBudget(parsed);
    }

    if (parsed && parsed.version === 3 && Array.isArray(parsed.categories)) {
      return normalizeSerializedBudget(parsed);
    }

    if (looksLikeV2(parsed)) {
      return normalizeSerializedBudget(
        serializedV3ToV4(serializedV2ToV3(parsed)),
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
  return toShareUrl("budget", encodeBudget(plan));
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

/** The code of a shared Lab simulation. */
export function getLabCodeFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.hash.replace(/^#/, "")).get("lab");
}

/** Take whatever was shared out of the URL. */
export function clearSharedFromUrl(): void {
  if (typeof window === "undefined") return;
  if (getBudgetCodeFromUrl() === null && getLabCodeFromUrl() === null) return;
  const url = new URL(window.location.href);
  url.searchParams.delete("budget");
  url.hash = "";
  window.history.replaceState(null, "", url.pathname + url.search);
}

/** Remove a shared plan from a URL before it is reported to analytics. */
export function redactBudgetFromUrl(rawUrl: string): string {
  // A password reset link carries a token
  return rawUrl.replace(/([?&])(?:budget|token)=[^&#]*&?/g, "$1").replace(/#.*$/, "").replace(/[?&]$/, "");
}

export function getBudgetPreview(data: SerializedBudgetV4): BudgetPreview {
  return getSerializedPreview(data);
}
