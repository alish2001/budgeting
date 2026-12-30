import { useSyncExternalStore } from "react";
import { hasUnsaved } from "@/lib/device";
import { HAS_BACKEND } from "@/lib/has-backend";

export type SyncStatus = "checking" | "signed-out" | "saved" | "saving" | "offline";

let current: SyncStatus = HAS_BACKEND ? "checking" : "signed-out";
const listeners = new Set<() => void>();

export function setSyncStatus(next: SyncStatus) {
  if (next === current) return;
  current = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Where keeping the plan in the account stands. Always "signed-out" without a database. */
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

let save: (() => Promise<boolean>) | null = null;

/** Whatever keeps the account up to date says how to save right now. */
export function setSaver(next: (() => Promise<boolean>) | null) {
  save = next;
}

/** Whether everything here has reached the account. */
export async function finishSaving(): Promise<boolean> {
  return save ? save() : !hasUnsaved();
}
