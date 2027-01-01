import { useSyncExternalStore } from "react";
import type { StoredState } from "@/backend/plan-store";
import { useOwner } from "@/lib/account";
import { callApi } from "@/lib/api";
import { getMissing, getScope, type DateRange } from "@/lib/date-range";
import { useSyncStatus } from "@/lib/sync-status";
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

let loadHistory: { load: () => Promise<boolean>; isLoaded: () => boolean } | null = null;
export function setHistoryLoader(loader: typeof loadHistory) { loadHistory = loader; }
/** Up to this many purchases are quick to read. */
const FEW = 1_000;
/** Whether everything is here, or could be in a moment. */
export const hasHistory = () => !loadHistory || loadHistory.isLoaded() || count <= FEW;
/** Every purchase there is. Only for what can't be answered from some months. */
export async function ensureHistory() { return loadHistory ? loadHistory.load() : true; }


export type MonthRows = Pick<StoredState["spending"], "transactions" | "names">;

/** One month, or several as 2026-10..2026-12. Only publish them complete. A changed revision invalidates every page. */
export async function readMonth(month: string, revision: number, stillWanted: () => boolean): Promise<MonthRows | Response | null> {
  const path = "/api/transactions?month=" + encodeURIComponent(month) + "&revision=" + revision;
  const rows: MonthRows = { transactions: [], names: {} };
  let offset = 0;
  while (stillWanted()) {
    const response = await callApi(path + (offset ? "&offset=" + offset : ""));
    if (!response.ok) return response;
    const page = await response.json() as MonthRows & { next: number | null };
    rows.transactions.push(...page.transactions);
    Object.assign(rows.names, page.names);
    if (page.next === null) return rows;
    if (!Number.isSafeInteger(page.next) || page.next <= offset) throw new Error("Invalid transaction page");
    offset = page.next;
  }
  return null;
}

// The rows live in BudgetProvider. This index also records successfully loaded empty months.
type Months = { loaded: ReadonlySet<string>; error?: { /** The scope that was wanted. */ month: string; retry: () => void } };
const initial: Months = { loaded: new Set() };
let months = initial;
export function publishMonths(loaded: ReadonlySet<string>, error?: Months["error"]) {
  months = { loaded: new Set(loaded), error };
  listeners.forEach(fn => fn());
}
export function useMonths() {
  return useSyncExternalStore(subscribe, () => months, () => initial);
}

export type RangeStatus = { is: "here" } | { is: "loading" } | { is: "failed"; retry?: () => void };
const HERE: RangeStatus = { is: "here" };

/** Whether every purchase in a range is here. Without an account they always are. */
export function useRangeStatus(range: DateRange): RangeStatus {
  const { loaded, error } = useMonths();
  const status = useSyncStatus();
  const owner = useOwner();
  if (!owner || status === "signed-out" || !getMissing(getScope(range), loaded)) return HERE;
  const retry = error?.month === getScope(range) ? error.retry : undefined;
  return retry || status === "offline" ? { is: "failed", retry } : { is: "loading" };
}
