import { useSyncExternalStore } from "react";
import { callApi } from "@/lib/api";
import type { ImportedData } from "@/lib/account-import";
import { LunchMoneyError, type LunchMoneyFailure } from "@/lib/lunch-money";
import type { LunchMoneyConnection } from "@/lib/lunch-money-connection";

/** A key waiting to be saved, once what was imported with it is. */
export interface KeyToSave {
  once?: boolean;
  receipt?: string;
  /** Null for the one that's saved already. */
  key: string | null;
  since: string;
  leftOut: string[];
}

export interface LunchMoneySync {
  /** Null until known, and whenever nobody is signed in. */
  connection: LunchMoneyConnection | null;
  isSyncing: boolean;
  /** Someone asked for a sync; it starts as soon as everything here is saved. */
  isWanted: boolean;
  receipt?: string | null;
  full?: boolean;
  keyToSave: KeyToSave | null;
  /** The last try never got an answer. */
  isUnreachable: boolean;
}

const INITIAL: LunchMoneySync = { connection: null, isSyncing: false, isWanted: false, keyToSave: null, isUnreachable: false };
let current = INITIAL;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getLunchMoneySync = () => current;

export function setLunchMoneySync(next: Partial<LunchMoneySync>) {
  current = { ...current, ...next };
  listeners.forEach((listener) => listener());
}

/** Whether a key is saved and how syncing goes. Nothing ever changes here without a database. */
export function useLunchMoneySync(): LunchMoneySync {
  return useSyncExternalStore(subscribe, getLunchMoneySync, () => INITIAL);
}

/** Asks for a sync now, saving a new key first if there is one. */
export function requestSync(keyToSave: KeyToSave | null = null, full = false) {
  setLunchMoneySync({ receipt: null, full, isWanted: true, isUnreachable: false, ...(keyToSave ? { keyToSave } : {}) });
}

/** Swaps the saved key for another. Gives back what went wrong, or null; then the old one is still there. */
export async function replaceKey(key: string): Promise<LunchMoneyFailure | null> {
  const response = await callApi("/api/lunch-money", { method: "PUT", body: { key } }).catch(() => null);
  if (!response) return "unreachable";
  // The server turns away what can't be a key before asking Lunch Money.
  if (response.status === 400) return "key";
  const answer = (await response.json().catch(() => null)) as LunchMoneyConnection | null;
  if (response.status === 422) return answer?.problem ?? "failed";
  if (!response.ok || !answer) return "failed";
  setLunchMoneySync({ connection: answer });
  return null;
}

/** What the importer reads, with the saved key, which only the server can use. */
export async function readWithSavedKey(since: string, signal: AbortSignal): Promise<ImportedData> {
  const response = await callApi(`/api/lunch-money/import?since=${since}`).catch(() => null);
  if (signal.aborted) throw signal.reason;
  if (!response) throw new LunchMoneyError("unreachable");
  const answer: unknown = await response.json().catch(() => null);
  if (response.status === 422) throw new LunchMoneyError((answer as LunchMoneyConnection | null)?.problem ?? "failed");
  if (!response.ok || !answer) throw new LunchMoneyError("failed");
  return answer as ImportedData;
}

export async function removeSavedKey(): Promise<boolean> {
  const response = await callApi("/api/lunch-money", { method: "DELETE" }).catch(() => null);
  if (!response?.ok) return false;
  setLunchMoneySync({ connection: (await response.json()) as LunchMoneyConnection, keyToSave: null, isWanted: false });
  return true;
}
