import { useMemo, useSyncExternalStore } from "react";
import { localToday } from "@/lib/bank-csv";
import {
  clearSharedFromUrl,
  getBudgetCodeFromUrl,
  getLabCodeFromUrl,
} from "@/lib/budget-serialization";
import { HAS_BACKEND } from "@/lib/has-backend";
import { readRange, RECENT, thisMonth, type DateRange } from "@/lib/date-range";

/** Settings and Rewind have a view of their own but no tab. */
export type DashboardView = "overview" | "plan" | "flow" | "future" | "lab" | "settings" | "rewind";
export const DASHBOARD_VIEWS: DashboardView[] = ["overview", "plan", "flow", "future", "lab"];

const CHANGE_EVENT = "oversight:urlchange";

function subscribe(onChange: () => void) {
  const events = ["popstate", "hashchange", CHANGE_EVENT];
  events.forEach((event) => window.addEventListener(event, onChange));
  return () => events.forEach((event) => window.removeEventListener(event, onChange));
}

function readView(): DashboardView {
  const view = new URLSearchParams(window.location.search).get("view");
  if (view === "settings") return view;
  // Only an account remembers the past. Without one, /rewind shows it on made-up money
  if (view === "rewind" && HAS_BACKEND) return view;
  // What Overview was called before
  if (view === "transactions") return "overview";
  // Exploring had a page of its own before Flow showed purchases.
  if (view === "explore") return "flow";
  return DASHBOARD_VIEWS.find((candidate) => candidate === view) ?? "plan";
}

export function useDashboardView(): DashboardView {
  return useSyncExternalStore(subscribe, readView, () => "plan");
}

export const getViewHref = (view: DashboardView) => (view === "plan" ? "/" : `/?view=${view}`);

/** Your year is a page of its own, and closing it goes back to where it was opened. */
export const getWrappedHref = (from: DashboardView) => `/wrapped?from=${from}`;
export function readFrom(): DashboardView {
  const from = new URLSearchParams(window.location.search).get("from");
  return DASHBOARD_VIEWS.find((view) => view === from) ?? "plan";
}

export function setDashboardView(view: DashboardView): void {
  if (view === readView()) return;
  const url = new URL(window.location.href);
  url.searchParams.delete("month");
  url.searchParams.delete("list");
  if (view === "plan") url.searchParams.delete("view");
  else url.searchParams.set("view", view);
  window.history.pushState(null, "", url.pathname + url.search);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * For a month, or any other days an address can hold. Going from month to month doesn't
 * fill up the back button.
 */
export function openOverview(range = localToday().slice(0, 7)): void {
  const url = new URL(window.location.href);
  const isOpen = readView() === "overview";
  url.searchParams.delete("month");
  url.searchParams.set("view", "overview");
  url.searchParams.set("range", range);
  window.history[isOpen ? "replaceState" : "pushState"](null, "", url.pathname + url.search);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Transactions as they happened, or by category. */
export type ListShape = "recent" | "category";

function readListShape(): ListShape {
  return new URLSearchParams(window.location.search).get("list") === "category" ? "category" : "recent";
}

export function useListShape(): ListShape {
  return useSyncExternalStore(subscribe, readListShape, () => "recent");
}

export function setListShape(shape: ListShape): void {
  const url = new URL(window.location.href);
  if (shape === "recent") url.searchParams.delete("list");
  else url.searchParams.set("list", shape);
  window.history.replaceState(null, "", url.pathname + url.search);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Where each page starts. A month that only just began has nothing to flow yet. */
const getUsualRange = (view: DashboardView) => (view === "flow" ? RECENT : thisMonth().code);

/** Older links name a single month. */
function readRangeCode(): string {
  const query = new URLSearchParams(window.location.search);
  return [query.get("range"), query.get("month")].find((code) => readRange(code)) ?? getUsualRange(readView());
}

/** The days a page would open with. */
export const readRangeFor = (view: DashboardView): DateRange => {
  const query = new URLSearchParams(window.location.search);
  return readRange(query.get("range")) ?? readRange(query.get("month")) ?? readRange(getUsualRange(view))!;
};

/** The days to look at purchases for. Every page shares them, so moving between pages keeps them. */
export function useRange(): DateRange {
  const code = useSyncExternalStore(subscribe, readRangeCode, () => "");
  return useMemo(() => readRange(code) ?? thisMonth(), [code]);
}

/** Going from month to month doesn't fill up the back button. */
export function setRange({ code }: DateRange): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("month");
  url.searchParams.set("range", code);
  // What the entry remembers stays, such as how far someone zoomed in.
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Flow of the plan, or of what was really spent. */
export type FlowSide = "planned" | "actual";

function readFlowSide(): FlowSide | null {
  const query = new URLSearchParams(window.location.search);
  const side = query.get("show");
  if (side === "planned" || side === "actual") return side;
  return query.get("view") === "explore" ? "actual" : null;
}

/** The side somebody asked for. Null leaves it to what there is to show: see `useFlowSide`. */
export function useAskedFlowSide(): FlowSide | null {
  return useSyncExternalStore(subscribe, readFlowSide, () => null);
}

/** With a range, both go in one change: the router loses the second of two right after each other. */
export function openFlow(side: FlowSide, range?: DateRange): void {
  const url = new URL(window.location.href);
  const isOpen = readView() === "flow";
  url.searchParams.set("view", "flow");
  url.searchParams.set("show", side);
  if (range) {
    url.searchParams.delete("month");
    url.searchParams.set("range", range.code);
  }
  window.history[isOpen ? "replaceState" : "pushState"](isOpen ? window.history.state : null, "", url.pathname + url.search);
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

/** The shared Lab simulation in the URL, if any. */
export function useSharedLabCode(): string | null {
  return useSyncExternalStore(subscribe, getLabCodeFromUrl, () => null);
}

export function dismissSharedCode(): void {
  clearSharedFromUrl();
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
