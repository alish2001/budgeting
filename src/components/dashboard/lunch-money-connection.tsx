"use client";

import { useEffect, useState } from "react";
import { ExternalLink, LoaderCircle } from "lucide-react";
import { TextField } from "@/components/dashboard/form-fields";
import { Button } from "@/components/ui/button";
import type { LunchMoneyFailure } from "@/lib/lunch-money";
import { removeSavedKey, replaceKey, requestSync, useLunchMoneySync } from "@/lib/lunch-money-sync";

export const KEYS_PAGE = "https://my.lunchmoney.app/developers";

const SYNC_FAILURES: Record<LunchMoneyFailure, string> = {
  key: "Lunch Money stopped accepting this key.",
  unreachable: "Lunch Money couldn’t be reached. Nothing here changed.",
  busy: "Lunch Money is limiting requests right now. Try again in a minute.",
  failed: "The last sync didn’t work, so nothing here changed.",
};

/** A saved key: how the last sync went, and replacing or removing it. */
export function LunchMoneyConnection({ onImport }: { onImport?: () => void }) {
  const { connection, isSyncing, isWanted, isUnreachable } = useLunchMoneySync();
  const [now, setNow] = useState(() => Date.now());
  const [isReplacing, setIsReplacing] = useState(false);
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
        {onImport && (
          <Button variant="outline" className="justify-self-end pointer-coarse:h-11" onClick={onImport}>
            Add a key
          </Button>
        )}
      </div>
    );
  }
  const remove = async () => {
    setRemoval("removing");
    setRemoval((await removeSavedKey()) ? null : "failed");
  };
  if (connection.isPaused) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">
          Your key is saved, but nothing syncs until you import again.
        </p>
        <div className="flex gap-2">
          <Button
            variant="ghost"
            className="text-muted-foreground pointer-coarse:h-11"
            disabled={removal === "removing"}
            onClick={() => void remove()}
          >
            {removal === "failed" ? "Couldn’t remove it. Try again" : "Remove key"}
          </Button>
          {onImport && (
            <Button className="pointer-coarse:h-11" onClick={onImport}>
              Import…
            </Button>
          )}
        </div>
      </div>
    );
  }
  const isRunning = isSyncing || isWanted;
  const problem = isUnreachable
    ? "Couldn’t sync just now. Check your connection, then try again."
    : connection.problem && SYNC_FAILURES[connection.problem];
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
          !isReplacing && (
            <Button className="pointer-coarse:h-11" onClick={() => setIsReplacing(true)}>
              New key
            </Button>
          )
        ) : (
          <Button className="pointer-coarse:h-11" disabled={isRunning} onClick={() => requestSync()}>
            {isRunning && <LoaderCircle className="animate-spin motion-reduce:animate-none" />}
            Sync now
          </Button>
        )}
      </div>
      <Button variant="ghost" disabled={isRunning} onClick={() => requestSync(null, true)}>
        Check all dates for older deletions
      </Button>
      {problem && !isRunning && (
        <p role="alert" className="-mt-2 text-sm text-negative">
          {problem}
        </p>
      )}
      {isReplacing ? (
        <NewKey onClose={() => setIsReplacing(false)} />
      ) : removal ? (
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
        <div className="-mx-3 flex flex-wrap gap-x-2">
          <Button variant="ghost" className="text-muted-foreground pointer-coarse:h-11" disabled={isRunning} onClick={() => setRemoval("asking")}>
            Remove key
          </Button>
          <Button variant="ghost" className="text-muted-foreground pointer-coarse:h-11" disabled={isRunning} onClick={() => setIsReplacing(true)}>
            Replace key
          </Button>
          {onImport && (
            <Button variant="ghost" className="ml-auto text-muted-foreground pointer-coarse:h-11" disabled={isRunning} onClick={onImport}>
              Import again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

const KEY_FAILURES: Record<LunchMoneyFailure, string> = {
  key: "Lunch Money didn’t accept that key, so the old one stays.",
  unreachable: "Couldn’t save it. Check your connection, then try again.",
  busy: "Lunch Money is limiting requests right now. Try again in a minute.",
  failed: "Couldn’t save it. Try again in a bit.",
};

/** Takes the place of the saved key, and carries on with the same accounts. */
function NewKey({ onClose }: { onClose: () => void }) {
  const [key, setKey] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!key.trim()) return setProblem("Paste your key first.");
    setIsBusy(true);
    setProblem("");
    const failure = await replaceKey(key.trim());
    setIsBusy(false);
    if (failure) return setProblem(KEY_FAILURES[failure]);
    requestSync();
    onClose();
  };

  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <TextField
        label="New API key"
        type="password"
        name="lunch-money-key"
        value={key}
        onChange={setKey}
        placeholder="Paste it here…"
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
        autoFocus
        aria-invalid={problem !== ""}
        aria-describedby="new-key-problem"
      />
      <p id="new-key-problem" role="alert" className="text-sm text-negative empty:hidden">
        {problem}
      </p>
      <div className="flex items-center justify-between gap-2">
        <Button asChild variant="ghost" className="-ml-3 text-muted-foreground pointer-coarse:h-11">
          <a href={KEYS_PAGE} target="_blank" rel="noopener noreferrer">
            Get a key <ExternalLink />
          </a>
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" className="pointer-coarse:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" className="pointer-coarse:h-11" disabled={isBusy}>
            {isBusy && <LoaderCircle className="animate-spin motion-reduce:animate-none" />}
            Save key
          </Button>
        </div>
      </div>
    </form>
  );
}

export function formatAgo(date: string, now: number): string {
  const minutes = Math.round((now - Date.parse(date)) / 60_000);
  if (minutes < 1) return "Just now";
  const format = new Intl.RelativeTimeFormat("en-US");
  if (minutes < 60) return format.format(-minutes, "minute");
  const hours = Math.round(minutes / 60);
  return hours < 24 ? format.format(-hours, "hour") : format.format(-Math.round(hours / 24), "day");
}
