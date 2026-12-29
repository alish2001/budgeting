import { useSyncExternalStore } from "react";

/** Which sections of the plan are folded. A habit of this device, so it stays out of the plan. */
const STORAGE_KEY = "oversight-collapsed-sections";
const NONE: readonly string[] = [];

let collapsed: readonly string[] | null = null;
const listeners = new Set<() => void>();

function read(): readonly string[] {
  if (collapsed) return collapsed;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    collapsed = Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : NONE;
  } catch {
    collapsed = NONE;
  }
  return collapsed;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export function useCollapsedSections(): readonly string[] {
  return useSyncExternalStore(subscribe, read, () => NONE);
}

export function setCollapsed(ids: readonly string[], isCollapsed: boolean): void {
  const others = read().filter((id) => !ids.includes(id));
  collapsed = isCollapsed ? [...others, ...ids] : others;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(collapsed));
  } catch {
    // Storage is blocked, so it lasts until the page closes.
  }
  listeners.forEach((listener) => listener());
}
