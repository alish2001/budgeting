import type { LunchMoneyFailure } from "@/lib/lunch-money";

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
