"use client";

import { useEffect } from "react";
import { setLunchMoneySync, useLunchMoneySync } from "@/lib/lunch-money-sync";

/** Only a confirmed server write earns an import receipt. */
export function LunchMoneyNotice({ onOpen }: { onOpen: () => void }) {
  const { connection, isSyncing, isWanted, receipt, isUnreachable } = useLunchMoneySync();
  useEffect(() => {
    if (!receipt || isSyncing) return;
    const timer = window.setTimeout(() => setLunchMoneySync({ receipt: null }), 5000);
    return () => window.clearTimeout(timer);
  }, [receipt, isSyncing]);
  const note = "fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 z-40 max-w-[90vw] rounded-xl border bg-popover px-4 py-3 text-sm shadow-lg md:bottom-4";
  if (isWanted || isSyncing) return <p className={note} role="status">Reading Lunch Money…</p>;
  if (isUnreachable || connection?.problem) return (
    <div className={note} role="alert">
      {connection?.problem === "key" ? "Lunch Money needs a new key." : "Couldn’t confirm the transaction import. Check your purchases before retrying."}
      <button className="ml-2 underline" onClick={onOpen}>Open Lunch Money</button>
    </div>
  );
  if (receipt) return <p className={note} role="status">{receipt}</p>;
  return null;
}
