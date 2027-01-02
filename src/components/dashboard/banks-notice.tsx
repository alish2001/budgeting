"use client";

import { useState } from "react";
import { useBanksSync } from "@/lib/banks-sync";

const NOTE_CLASS =
  "fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 z-40 max-w-[90vw] rounded-xl border bg-popover px-4 py-3 text-sm shadow-lg md:bottom-4";

/** Says when a bank is being read because someone asked, and when one needs them. */
export function BanksNotice({ onOpen }: { onOpen: (bankId: string) => void }) {
  const { state, isSyncing, isLoud, wanted } = useBanksSync();
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (wanted === "now" || (isSyncing && isLoud)) return <p className={NOTE_CLASS} role="status">Reading your bank…</p>;
  const stuck = state?.banks.find(({ id, problem }) => problem === "sign-in" && id !== dismissed);
  if (!stuck) return null;
  return (
    <div className={NOTE_CLASS} role="status">
      {stuck.name} wants you to sign in again.
      <button className="ml-3 font-medium underline underline-offset-4" onClick={() => onOpen(stuck.id)}>Sign in</button>
      <button className="ml-3 text-muted-foreground hover:text-foreground" onClick={() => setDismissed(stuck.id)}>Later</button>
    </div>
  );
}
