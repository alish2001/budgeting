"use client";

import { KeyRound } from "lucide-react";
import { useLunchMoneySync } from "@/lib/lunch-money-sync";
import { useSyncStatus } from "@/lib/sync-status";

/** Syncing is quiet, except when it has stopped and only a new key gets it going again. */
export function LunchMoneyNotice({ onOpen }: { onOpen: () => void }) {
  const { connection, isSyncing, keyToSave } = useLunchMoneySync();
  const status = useSyncStatus();
  if (connection?.problem !== "key" || !connection.isSaved || isSyncing || keyToSave || status !== "saved") return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 z-40 inline-flex h-9 items-center gap-2 rounded-full border border-border bg-popover px-3 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring md:bottom-4 pointer-coarse:h-11 pointer-coarse:px-4"
    >
      <KeyRound className="size-3.5" aria-hidden /> Lunch Money needs a new key
    </button>
  );
}
