import { useSyncExternalStore } from "react";
import type { StoredState } from "@/backend/plan-store";
import { callApi } from "@/lib/api";
import { dropLoneLinks } from "@/lib/transfers";

export type AccountPage = StoredState & { next: number | null; total: number };

/** A concurrent write invalidates the page offsets. Discard partial results and restart once. */
export async function readAccount(scope: string, after?: number, restart = true): Promise<Response | AccountPage | null> {
  const path = "/api/state?scope=" + encodeURIComponent(scope);
  const first = await callApi(path + (after ? "&after=" + after : ""));
  if (!first.ok) return first;
  const state = await first.json() as AccountPage | null;
  if (!state) return null;
  while (state.next) {
    const response = await callApi(path + "&revision=" + state.revision + "&offset=" + state.next);
    if (response.status === 409 && restart) return readAccount(scope, undefined, false);
    if (!response.ok) return response;
    const page = await response.json();
    if (!page || (page.next && page.next <= state.next)) throw new Error("Invalid page");
    state.spending.transactions.push(...page.transactions);
    Object.assign(state.spending.names, page.names);
    state.next = page.next;
  }
  if (scope === "all") state.spending.transactions = dropLoneLinks(state.spending.transactions);
  return state;
}

let count = 0;
const listeners = new Set<() => void>();
export function setAccountCount(next: number | ((previous: number) => number)) {
  count = typeof next === "function" ? next(count) : next;
  listeners.forEach(fn => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function useAccountCount() {
  return useSyncExternalStore(subscribe, () => count, () => 0);
}

/** Explore needs every purchase. Up to this many are quick to read. */
const FEW = 1_000;
let loadHistory: { load: () => Promise<boolean>; isLoaded: () => boolean } | null = null;
export function setHistoryLoader(loader: typeof loadHistory) { loadHistory = loader; }
/** Whether everything is here, or could be in a moment. */
export const hasHistory = () => !loadHistory || loadHistory.isLoaded() || count <= FEW;
export async function ensureHistory() { return loadHistory ? loadHistory.load() : true; }
