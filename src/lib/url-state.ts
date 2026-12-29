import { useSyncExternalStore } from "react";
import { clearBudgetFromUrl, getBudgetCodeFromUrl } from "@/lib/budget-serialization";

export type DashboardView = "plan" | "flow" | "future";
export const DASHBOARD_VIEWS: DashboardView[] = ["plan", "flow", "future"];

const CHANGE_EVENT = "oversight:urlchange";

function subscribe(onChange: () => void) {
  const events = ["popstate", "hashchange", CHANGE_EVENT];
  events.forEach((event) => window.addEventListener(event, onChange));
  return () => events.forEach((event) => window.removeEventListener(event, onChange));
}

function readView(): DashboardView {
  const view = new URLSearchParams(window.location.search).get("view");
  return DASHBOARD_VIEWS.find((candidate) => candidate === view) ?? "plan";
}

export function useDashboardView(): DashboardView {
  return useSyncExternalStore(subscribe, readView, () => "plan");
}

export function setDashboardView(view: DashboardView): void {
  if (view === readView() && readMonth() === null) return;
  const url = new URL(window.location.href);
  url.searchParams.delete("month");
  if (view === "plan") url.searchParams.delete("view");
  else url.searchParams.set("view", view);
  window.history.pushState(null, "", url.pathname + url.search);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The month whose actual spending is on screen, as YYYY-MM. Part of the plan view. */
function readMonth(): string | null {
  const month = new URLSearchParams(window.location.search).get("month");
  return readView() === "plan" && month && /^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month) ? month : null;
}

export function useSpendingMonth(): string | null {
  return useSyncExternalStore(subscribe, readMonth, () => null);
}

/** Open a month's spending. Going from month to month doesn't fill up the back button. */
export function openSpendingMonth(month: string): void {
  const url = new URL(window.location.href);
  const isOpen = readMonth() !== null;
  url.searchParams.delete("view");
  url.searchParams.set("month", month);
  window.history[isOpen ? "replaceState" : "pushState"](null, "", url.pathname + url.search);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export type Period = "month" | "year";

function readPeriod(): Period {
  return new URLSearchParams(window.location.search).get("per") === "year" ? "year" : "month";
}

export function usePeriod(): Period {
  return useSyncExternalStore(subscribe, readPeriod, () => "month");
}

export function setPeriod(period: Period): void {
  const url = new URL(window.location.href);
  if (period === "month") url.searchParams.delete("per");
  else url.searchParams.set("per", period);
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The shared plan in the URL, if any. Reacts to links pasted into this tab. */
export function useSharedCode(): string | null {
  return useSyncExternalStore(subscribe, getBudgetCodeFromUrl, () => null);
}

export function dismissSharedCode(): void {
  clearBudgetFromUrl();
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
