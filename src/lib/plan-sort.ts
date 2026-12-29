import { useSyncExternalStore } from "react";

/** How the plan's lists are ordered. A way of looking at it, so it stays out of the plan. */
export type PlanSort = "largest" | "manual";

const STORAGE_KEY = "oversight-plan-sort";
let current: PlanSort | null = null;
const listeners = new Set<() => void>();

function read(): PlanSort {
  if (current) return current;
  try {
    current = localStorage.getItem(STORAGE_KEY) === "manual" ? "manual" : "largest";
  } catch {
    current = "largest";
  }
  return current;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export function usePlanSort(): PlanSort {
  return useSyncExternalStore(subscribe, read, () => "largest");
}

export function setPlanSort(sort: PlanSort): void {
  current = sort;
  try {
    localStorage.setItem(STORAGE_KEY, sort);
  } catch {
    // Storage is blocked, so it lasts until the page closes.
  }
  listeners.forEach((listener) => listener());
}
