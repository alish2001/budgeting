"use client";

import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { formatAgo } from "@/components/dashboard/lunch-money-connection";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Button } from "@/components/ui/button";
import type { Bank, BankFailure } from "@/lib/banks";
import { disconnectBank, requestBankSync, useBanksSync } from "@/lib/banks-sync";

const PROBLEMS: Partial<Record<BankFailure, string>> = {
  "sign-in": "Wants you to sign in again",
  gone: "Access has ended. Connect it again to go on",
  unreachable: "Couldn’t be reached. Nothing here changed",
  busy: "Busy right now. Try again in a minute",
  failed: "The last sync didn’t work. Nothing here changed",
};

/** The connected banks, in Settings. Nothing where none can be connected. */
export function BanksSection() {
  const { state, isSyncing, wanted, isUnreachable } = useBanksSync();
  const { openBanks } = useDetailDialogs();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!state?.isAvailable) return null;
  const isRunning = isSyncing || wanted !== null;
  const hasActive = state.banks.some(({ isWaiting }) => !isWaiting);
  return (
    <section aria-label="Banks" className="grid gap-3 py-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h3 className="font-medium">Banks</h3>
          <p className="text-sm text-muted-foreground">
            {state.banks.length === 0 ? "Balances and transactions, straight from your bank" : state.left === 0 ? "No more can be connected right now" : "Kept up to date a few times a day"}
          </p>
        </div>
        <div className="flex gap-2">
          {hasActive && (
            <Button variant="outline" className="pointer-coarse:h-11" disabled={isRunning} onClick={() => requestBankSync()}>
              {isRunning && <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden />} Sync now
            </Button>
          )}
          {state.left !== 0 && (
            <Button variant="outline" className="pointer-coarse:h-11" onClick={() => openBanks()}>Connect…</Button>
          )}
        </div>
      </div>
      {isUnreachable && !isRunning && <p role="alert" className="text-sm text-negative">Couldn’t sync just now. Check your connection, then try again.</p>}
      {state.banks.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {state.banks.map((bank) => <BankRow key={bank.id} bank={bank} now={now} isRunning={isRunning} isLimited={state.left !== null} />)}
        </ul>
      )}
    </section>
  );
}

function describe(bank: Bank, now: number): string {
  if (bank.isWaiting) return "Connected. Look over its accounts to bring them in";
  if (bank.problem) return PROBLEMS[bank.problem] ?? PROBLEMS.failed!;
  if (!bank.lastSyncedAt) return "Not read yet";
  return bank.isCatchingUp ? "Older transactions are still coming in" : `Synced ${formatAgo(bank.lastSyncedAt, now).toLowerCase()}`;
}

function BankRow({ bank, now, isRunning, isLimited }: { bank: Bank; now: number; isRunning: boolean; isLimited: boolean }) {
  const { openBanks } = useDetailDialogs();
  const [removal, setRemoval] = useState<"asking" | "busy" | "failed" | null>(null);
  const remove = async () => {
    setRemoval("busy");
    try {
      await disconnectBank(bank.id);
    } catch {
      setRemoval("failed");
    }
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-52">
        <p className="truncate">{bank.name}</p>
        <p role="status" className="text-sm text-muted-foreground">
          {removal === "failed"
            ? "Couldn’t disconnect it just now. Try again."
            : removal
              ? `What it brought in stays.${isLimited ? " Connecting it again later takes up another place." : ""}`
              : describe(bank, now)}
        </p>
      </div>
      {removal ? (
        <div className="flex gap-2">
          <Button variant="ghost" className="pointer-coarse:h-11" onClick={() => setRemoval(null)}>Keep it</Button>
          <Button variant="destructive" className="pointer-coarse:h-11" disabled={removal === "busy"} onClick={() => void remove()}>Disconnect</Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button variant="ghost" className="text-muted-foreground pointer-coarse:h-11" disabled={isRunning} onClick={() => setRemoval("asking")}>Disconnect</Button>
          {bank.isWaiting && <Button className="pointer-coarse:h-11" onClick={() => openBanks(bank.id)}>Look over</Button>}
          {!bank.isWaiting && !bank.problem && <Button variant="ghost" className="pointer-coarse:h-11" disabled={isRunning} onClick={() => openBanks(bank.id)}>Accounts</Button>}
          {!bank.isWaiting && bank.problem === "sign-in" && <Button className="pointer-coarse:h-11" onClick={() => openBanks(bank.id)}>Sign in</Button>}
        </div>
      )}
    </li>
  );
}
