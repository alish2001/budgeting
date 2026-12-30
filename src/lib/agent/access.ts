import { useSyncExternalStore } from "react";

/**
 * How far someone's own agent may go on this device. Off until the person says otherwise,
 * and gone when they sign out, like everything named oversight-*.
 */
export type AgentAccess = "off" | "look" | "change";

const STORAGE_KEY = "oversight-agent";
let access: AgentAccess | null = null;
const listeners = new Set<() => void>();

/** Anything it doesn't know is off. */
export const toAccess = (value: unknown): AgentAccess => (value === "look" || value === "change" ? value : "off");

export function readAccess(): AgentAccess {
  if (access) return access;
  try {
    access = toAccess(localStorage.getItem(STORAGE_KEY));
  } catch {
    access = "off";
  }
  return access;
}

export function setAccess(next: AgentAccess): void {
  access = next;
  try {
    if (next === "off") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Storage is blocked, so it lasts until the page closes
  }
  listeners.forEach((listener) => listener());
}

function subscribe(onChange: () => void): () => void {
  // Switched off in one tab is off in all of them
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    access = null;
    onChange();
  };
  listeners.add(onChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", handleStorage);
  };
}

export const useAgentAccess = (): AgentAccess => useSyncExternalStore(subscribe, readAccess, () => "off");
