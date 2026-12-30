"use client";

import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Button } from "@/components/ui/button";
import type { LunchMoneyFailure } from "@/lib/lunch-money";
import { removeSavedKey, requestSync, useLunchMoneySync } from "@/lib/lunch-money-sync";

const SYNC_FAILURES: Record<LunchMoneyFailure, string> = {
  key: "Lunch Money stopped accepting this key.",
  unreachable: "Lunch Money couldn’t be reached. Nothing here changed.",
  busy: "Lunch Money is limiting requests right now. Try again in a minute.",
  failed: "The last sync didn’t work, so nothing here changed.",
};

/** A saved key: how the last sync went, and what can be done about it. */
export function LunchMoneyConnection({ onNewKey: startOver }: { onNewKey?: () => void }) {
  const { openLunchMoney } = useDetailDialogs();
  const onNewKey = startOver ?? openLunchMoney;
  const { connection, isSyncing, isWanted, isUnreachable } = useLunchMoneySync();
  const [now, setNow] = useState(() => Date.now());
  const [removal, setRemoval] = useState<"asking" | "removing" | "failed" | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!connection?.isSaved) {
    return (
      <div className="grid gap-4">
        <p role="status" className="text-sm">
          Key removed. Everything it brought in is still here.
        </p>
        <Button variant="outline" className="justify-self-end pointer-coarse:h-11" onClick={onNewKey}>
          Add a key
        </Button>
      </div>
    );
  }
  const isRunning = isSyncing || isWanted;
  const problem = isUnreachable
    ? "Couldn’t sync just now. Check your connection, then try again."
    : connection.problem && SYNC_FAILURES[connection.problem];
  const remove = async () => {
    setRemoval("removing");
    setRemoval((await removeSavedKey()) ? null : "failed");
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="flex items-center gap-4 border-y border-border py-4">
        <div className="min-w-0 flex-1" role="status">
          <p className="text-sm text-muted-foreground">{isRunning ? "Syncing" : "Last synced"}</p>
          <p className="mt-0.5 text-lg font-semibold">
            {isRunning ? "Reading Lunch Money…" : connection.lastSyncedAt ? formatAgo(connection.lastSyncedAt, now) : "Not yet"}
          </p>
        </div>
        {connection.problem === "key" && !isRunning ? (
          <Button className="pointer-coarse:h-11" onClick={onNewKey}>
            New key
          </Button>
        ) : (
          <Button className="pointer-coarse:h-11" disabled={isRunning} onClick={() => requestSync()}>
            {isRunning && <LoaderCircle className="animate-spin motion-reduce:animate-none" />}
            Sync now
          </Button>
        )}
      </div>
      {problem && !isRunning && (
        <p role="alert" className="-mt-2 text-sm text-negative">
          {problem}
        </p>
      )}
      {removal ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {removal === "failed" ? "Couldn’t remove it. Try again." : "Stop syncing? What’s here stays."}
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" className="pointer-coarse:h-11" onClick={() => setRemoval(null)}>
              Keep it
            </Button>
            <Button variant="destructive" className="pointer-coarse:h-11" disabled={removal === "removing"} onClick={remove}>
              Remove key
            </Button>
          </div>
        </div>
      ) : (
        <div className="-mx-3 flex flex-wrap justify-between gap-2">
          <Button variant="ghost" className="text-muted-foreground pointer-coarse:h-11" disabled={isRunning} onClick={() => setRemoval("asking")}>
            Remove key
          </Button>
          <Button variant="ghost" className="text-muted-foreground pointer-coarse:h-11" disabled={isRunning} onClick={onNewKey}>
            Import again
          </Button>
        </div>
      )}
    </div>
  );
}

function formatAgo(date: string, now: number): string {
  const minutes = Math.round((now - Date.parse(date)) / 60_000);
  if (minutes < 1) return "Just now";
  const format = new Intl.RelativeTimeFormat("en-US");
  if (minutes < 60) return format.format(-minutes, "minute");
  const hours = Math.round(minutes / 60);
  return hours < 24 ? format.format(-hours, "hour") : format.format(-Math.round(hours / 24), "day");
}
