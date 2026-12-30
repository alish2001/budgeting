import type { LunchMoneyFailure } from "@/lib/lunch-money";

/** Longer than this since the last sync, and opening the page starts another. */
const STALE_AFTER_MS = 60 * 60_000;

/** Whether a Lunch Money key is saved, and how the last sync with it went. */
export interface LunchMoneyConnection {
  /** This server can keep a key at all. */
  canSave: boolean;
  isSaved: boolean;
  /** Saved, but unused until the person imports again: they started over. */
  isPaused: boolean;
  lastSyncedAt: string | null;
  problem: LunchMoneyFailure | null;
}

export function isSyncDue({ isSaved, isPaused, lastSyncedAt, problem }: LunchMoneyConnection, now = Date.now()): boolean {
  // Trying a refused key again won't help; it needs a new one.
  if (!isSaved || isPaused || problem === "key") return false;
  return lastSyncedAt === null || now - Date.parse(lastSyncedAt) > STALE_AFTER_MS;
}
