"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CloudOff } from "lucide-react";
import type { AppChanges, StoredState } from "@/backend/plan-store";
import { fetchPerson, useOwner } from "@/lib/account";
import { callApi } from "@/lib/api";
import { useDashboardView, useTransactionsMonth } from "@/lib/url-state";
import { publishMonths, readAccount, readMonth, setAccountCount, setHistoryLoader, type MonthRows } from "@/lib/account-read";
import { clearLegacyBudget, useBudget } from "@/lib/budget-context";
import { getWorths } from "@/lib/assets";
import { normalizePlan } from "@/lib/budget-normalize";
import {
  allowGuestStorage,
  forgetDevice,
  hasUnsaved,
  isDeviceForgotten,
  readOwner,
  setOwner,
  setUnsaved,
  watchOwner,
} from "@/lib/device";
import { getLunchMoneySync, setLunchMoneySync, useLunchMoneySync } from "@/lib/lunch-money-sync";
import type { LunchMoneyConnection } from "@/lib/lunch-money-connection";
import { rebase, type Rebased } from "@/lib/rebase";
import { batches, spendingPatch } from "@/lib/spending-patch";
import { EMPTY_SPENDING } from "@/lib/spending";
import { NO_TAGS } from "@/lib/spending-tags";
import { setSaver, setSyncStatus as setStatus, useSyncStatus } from "@/lib/sync-status";
import { retryDelay } from "@/lib/save-retry";
import { markTourSeen } from "@/lib/tour-storage";
import { cn } from "@/lib/utils";
import type { BudgetPlan } from "@/types/budget";

const SAVE_AFTER_MS = 900;

const SAVE_TRIES = 12;
const SAVE_WAIT_MS = 200;
const NOTE_CLASS =
  "fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 z-40 inline-flex h-9 items-center gap-2 rounded-full border border-border bg-popover px-3 text-xs text-muted-foreground md:bottom-4";

const seenIn = (plan: BudgetPlan) => Object.fromEntries(getWorths(plan).map(({ id, value }) => [id, value]));
const isSame = (a: Partial<Rebased>, b: Rebased) =>
  a.plan === b.plan && a.savedBudgets === b.savedBudgets && a.spending === b.spending;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function BackendSync() {
  const { state: plan, savedBudgets, spending, isHydrated, openStored } = useBudget();
  const status = useSyncStatus();
  const owner = useOwner();
  const lunchMoney = useLunchMoneySync();
  const view = useDashboardView();
  const month = useTransactionsMonth();
  const scope = view === "explore" || (typeof location !== "undefined" && location.pathname === "/wrapped") ? "all" : month;
  const wanted = useRef(scope);
  const loaded = useRef(new Set<string>());
  useEffect(() => { wanted.current = scope; }, [scope]);
  const latest = useRef<Rebased>({ plan, savedBudgets, spending });
  /** What the database has, as far as this device knows. Empty means all of it needs sending. */
  const agreed = useRef<Partial<Rebased> | null>(null);
  /** What was here when the page opened, if all of it had been saved. */
  const opened = useRef<Rebased | null>(null);
  const hasOpened = useRef(false);
  const revision = useRef(0);
  const isBusy = useRef(false);
  const attempts = useRef(0);
  const [failure, setFailure] = useState<{ at: number | null; status?: number } | null>(null);
  const fail = useCallback((response?: Response) => {
    const delay = retryDelay(attempts.current++, response);
    setFailure({ at: delay === null ? null : Date.now() + delay, status: response?.status });
    setStatus("offline");
  }, []);

  useEffect(() => watchOwner(), []);

  useEffect(() => {
    latest.current = { plan, savedBudgets, spending };
    if (!isHydrated) return;
    if (!hasOpened.current) {
      hasOpened.current = true;
      opened.current = latest.current;
      return;
    }
    const from = agreed.current ?? opened.current;
    if (from && !isSame(from, latest.current) && !isDeviceForgotten()) setUnsaved(true);
  }, [plan, savedBudgets, spending, isHydrated]);

  const agree = useCallback((next: number, state: Rebased) => {
    attempts.current = 0;
    setFailure(null);
    revision.current = next;
    agreed.current = state;
  }, []);

  const extendHistory = useCallback((requested: string, incoming: MonthRows, base: Rebased, here: Rebased) => {
    const known = new Set(base.spending.transactions.map(row => row.id));
    const rows = incoming.transactions.filter(row => !known.has(row.id));
    const extend = (state: Rebased) => ({ ...state, spending: { ...state.spending,
      transactions: [...state.spending.transactions, ...rows], names: { ...incoming.names, ...state.spending.names } } });
    const next = extend(base);
    const visible = isSame(base, here) ? next : extend(here);
    loaded.current.add(requested);
    agree(revision.current, next);
    openStored({ currentPlan: visible.plan, savedBudgets: visible.savedBudgets, spending: visible.spending }, undefined, true);
  }, [agree, openStored]);

  // Let the view leave its skeleton only after React has committed the rows.
  useEffect(() => {
    publishMonths(loaded.current);
  }, [spending, status]);
  useEffect(() => () => publishMonths(new Set()), []);

  const pull = useCallback(async () => {
    if (isDeviceForgotten()) return;
    const person = await fetchPerson().catch(() => undefined);
    if (person === undefined) return fail();
    if (isDeviceForgotten()) return;
    const owner = readOwner();
    if (person === null) {
      if (!agreed.current) {
        allowGuestStorage(true);
      }
      return setStatus("signed-out");
    }
    if (owner && owner.id !== person.id) {
      // Signed in as someone else without passing the sign-in page: start clean rather than mix the two
      forgetDevice();
      return window.location.reload();
    }
    allowGuestStorage(false);
    setOwner(person);
    const requested = wanted.current;
    const changing = !loaded.current.has(requested) && !loaded.current.has("all");
    const result = await readAccount(requested, changing ? undefined : revision.current).catch(() => new Response(null, { status: 503 }));
    if (isDeviceForgotten()) return;
    if (result instanceof Response) {
      if (result.status === 304) return setStatus("saving");
      if (result.status === 401) return setStatus("signed-out");
      return fail(result);
    }

    const stored = result;
    setAccountCount(stored?.total ?? 0);
    if (stored?.freshFrom && agreed.current && revision.current < stored.freshFrom) {
      // They started over on another device, so what's here is what they wiped
      forgetDevice();
      return window.location.reload();
    }
    if (!stored) {
      if (agreed.current?.plan) return fail();
      agreed.current = {};
      revision.current = 0;
      loaded.current.add("all");
      setUnsaved(true);
      return setStatus("saving");
    }
    const storedPlan = normalizePlan(stored.currentPlan);
    if (!storedPlan) return fail();
    markTourSeen();
    const here = latest.current;
    const base = agreed.current?.plan ? agreed.current as Rebased : null;
    if (base && stored.revision === revision.current) {
      if (changing) {
        extendHistory(requested, stored.spending, base, here);
      }
      return setStatus("saving");
    }
    const theirs: Rebased = { plan: storedPlan, savedBudgets: stored.savedBudgets, spending: stored.spending };
    const next = base && !isSame(base, here) ? rebase(base, here, theirs) : theirs;
    if (!next) return fail(new Response(null, { status: 409 }));
    loaded.current = new Set([requested]);
    agree(stored.revision, theirs);
    if (next === theirs) { setUnsaved(false); clearLegacyBudget(); }
    openStored({ currentPlan: next.plan, savedBudgets: next.savedBudgets, spending: next.spending });
    setStatus("saving");
  }, [agree, extendHistory, fail, openStored]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!isDeviceForgotten() && agreed.current && !isSame(agreed.current, latest.current)) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  useEffect(() => {
    if (!isHydrated) return;
    const start = window.setTimeout(() => void pull(), 0);
    return () => window.clearTimeout(start);
  }, [isHydrated, pull]);

  const push = useCallback(async (isRetry = false) => {
    if (!agreed.current || isBusy.current || isDeviceForgotten()) return;
    const now = latest.current;
    const changes: AppChanges = {};
    if (now.plan !== agreed.current.plan) changes.currentPlan = now.plan;
    if (now.savedBudgets !== agreed.current.savedBudgets) changes.savedBudgets = now.savedBudgets;
    if (now.spending !== agreed.current.spending) {
      // Leaving tags out would leave them alone, so taking them all away is said out loud.
      const isUntagged = !now.spending.tags && agreed.current.spending?.tags;
      changes.spending = isUntagged ? { ...now.spending, tags: NO_TAGS } : now.spending;
    }
    if (Object.keys(changes).length === 0) {
      setUnsaved(false);
      return setStatus("saved");
    }
    isBusy.current = true;
    // While offline, the note stays until a save has worked
    if (!isRetry) setStatus("saving");
    try {
      const creating = !agreed.current.plan;
      const seen = agreed.current.plan ? seenIn(agreed.current.plan) : undefined;
      const { spending, ...plans } = changes;
      const delta = spending && spendingPatch(agreed.current.spending ?? EMPTY_SPENDING, spending);
      let first = true;
      let joined: BudgetPlan | null = null;
      for (const patch of delta ? batches(delta) : [undefined]) {
        const body = { ...(first ? plans : {}), scoped: true, revision: revision.current, patch, seen: first && changes.currentPlan ? seen : undefined };
        const response = await callApi("/api/state", { method: "PUT", body });
        if (response.status === 409) return await pull();
        if (response.status === 401) return setStatus("signed-out");
        if (!response.ok) return fail(response);
        const saved = (await response.json()) as { revision: number; currentPlan?: BudgetPlan; state?: StoredState };
        revision.current = saved.revision;
        if (first) joined = normalizePlan(saved.currentPlan ?? saved.state?.currentPlan);
        first = false;
      }
      const isLatest = latest.current === now;
      const next = joined && isLatest ? { ...now, plan: joined } : now;
      if (delta) setAccountCount((storedCount) => storedCount + now.spending.transactions.length -
        (agreed.current?.spending?.transactions.length ?? 0));
      agree(revision.current, next);
      if (next !== now) openStored({ currentPlan: next.plan, savedBudgets: next.savedBudgets, spending: next.spending });
      if (creating) clearLegacyBudget();
      if (isLatest) setUnsaved(false);
      setStatus(isLatest ? "saved" : "saving");
    } catch {
      fail();
    } finally {
      isBusy.current = false;
    }
  }, [agree, fail, openStored, pull]);

  // Signing out waits for this
  useEffect(() => {
    setSaver(async () => {
      if (status === "offline" && (failure?.status !== undefined || !navigator.onLine)) return false;
      const isSaved = () => agreed.current !== null && isSame(agreed.current, latest.current);
      for (let tries = 0; tries < SAVE_TRIES && !isSaved(); tries++) {
        if (isBusy.current) await pause(SAVE_WAIT_MS);
        else if (agreed.current) {
          await push(true);
          if (attempts.current) return false;
        }
        else {
          await pull();
          // Offline, or the session ran out
          if (!agreed.current) return !hasUnsaved();
        }
        // What was just opened or typed takes a moment to be noticed
        if (!isSaved()) await pause(SAVE_WAIT_MS);
      }
      return isSaved();
    });
    return () => setSaver(null);
  }, [push, pull, status, failure]);

  // Also runs when a save ends, for whatever changed while it was on its way.
  useEffect(() => {
    if (status !== "saving" && status !== "saved") return;
    const timer = window.setTimeout(() => void push(), SAVE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [plan, savedBudgets, spending, status, push]);

  /** Reads what the database has now, once nothing is on its way there. */
  const catchUp = useCallback(async () => {
    while (isBusy.current) await pause(100);
    isBusy.current = true;
    try {
      await pull();
    } finally {
      isBusy.current = false;
    }
  }, [pull]);

  const requests = useRef(new Map<string, ReturnType<typeof readMonth>>());
  const [retryMonth, setRetryMonth] = useState(0);
  useEffect(() => {
    if ((status !== "saved" && status !== "saving") || !scope || lunchMoney.isSyncing) return;
    if (loaded.current.has(scope) || loaded.current.has("all")) return;
    const base = agreed.current;
    if (!base?.plan || !isSame(base, latest.current)) return;
    if (scope === "all") {
      if (status === "saved") void catchUp();
      return;
    }

    // Navigation uses the existing authenticated token. Only a revision conflict
    // requires another account snapshot. Reuse a pending read on quick back/forward.
    const version = revision.current;
    const key = version + "/" + scope;
    const pending = requests.current;
    const current = () => !isDeviceForgotten() && wanted.current === scope && revision.current === version;
    let active = true;
    const retry = () => {
      publishMonths(loaded.current);
      setRetryMonth(n => n + 1);
    };
    const load = async () => {
      const request = pending.get(key) ?? readMonth(scope, version, current).finally(() => pending.delete(key));
      pending.set(key, request);
      const result = await request.catch(() => new Response(null, { status: 503 }));
      if (!active || !current() || agreed.current !== base || !result) return;
      if (result instanceof Response) {
        if (result.status === 409) return catchUp();
        if (result.status === 401) return setStatus("signed-out");
        publishMonths(loaded.current, { month: scope, retry });
        return;
      }
      extendHistory(scope, result, base as Rebased, latest.current);
    };
    void load();
    return () => { active = false; };
  }, [status, scope, catchUp, extendHistory, lunchMoney.isSyncing, retryMonth, plan, spending, savedBudgets]);

  useEffect(() => {
    setHistoryLoader(async () => {
      if (loaded.current.has("all")) return true;
      const previous = wanted.current;
      wanted.current = "all";
      try {
        await catchUp();
      } finally {
        if (wanted.current === "all") wanted.current = previous;
      }
      // Wait for React to publish the new context to the assistant.
      await pause(0);
      return loaded.current.has("all");
    });
    return () => setHistoryLoader(null);
  }, [catchUp]);

  const syncLunchMoney = useCallback(async () => {
    const { keyToSave, full } = getLunchMoneySync();
    setLunchMoneySync({ isSyncing: true, isWanted: false, isUnreachable: false });
    try {
      if (keyToSave?.once) {
        const response = await callApi("/api/lunch-money/import", {
          method: "POST", body: { key: keyToSave.key, since: keyToSave.since },
        });
        if (!response.ok) throw new Error(`Import: ${response.status}`);
        const result = await response.json();
        if (!Number.isInteger(result?.changed) || !Number.isInteger(result?.removed)) throw new Error("Missing import result");
        setLunchMoneySync({ receipt: keyToSave.receipt });
        await catchUp();
        return;
      }
      if (keyToSave) {
        const response = await callApi("/api/lunch-money", { method: "PUT", body: keyToSave });
        const answer = (await response.json()) as LunchMoneyConnection;
        const { connection } = getLunchMoneySync();
        if (response.status === 422 && connection) {
          return setLunchMoneySync({ keyToSave: null, connection: { ...connection, problem: answer.problem ?? "failed" } });
        }
        if (!response.ok) throw new Error(`Saving the key: ${response.status}`);
        setLunchMoneySync({ keyToSave: null, connection: answer });
      }
      const response = await callApi(full ? "/api/lunch-money/sync?full=1" : "/api/lunch-money/sync", { method: "POST" });
      if (!response.ok) throw new Error(`Syncing: ${response.status}`);
      const connection = (await response.json()) as LunchMoneyConnection;
      if (!connection.problem && (connection as { counts?: unknown }).counts) {
        setLunchMoneySync({ receipt: keyToSave?.receipt });
        await catchUp();
      } else if (keyToSave) setLunchMoneySync({ isUnreachable: true });
      setLunchMoneySync({ connection });
    } catch {
      setLunchMoneySync({ isUnreachable: true });
    } finally {
      setLunchMoneySync({ isSyncing: false, ...(keyToSave?.once && { keyToSave: null }) });
    }
  }, [catchUp]);

  // Only from "saved", so a sync always starts from everything that's here.
  useEffect(() => {
    if (status !== "saved" || lunchMoney.isSyncing || !lunchMoney.connection) return;
    // Something that changed a moment ago still has to be sent. This runs again once it is.
    if (!agreed.current || !isSame(agreed.current, latest.current)) return;
    if (lunchMoney.isWanted) void syncLunchMoney();
  }, [status, lunchMoney, syncLunchMoney]);

  // On opening the page, and on coming back to it.
  const isSignedIn = status === "saved" || status === "saving";
  useEffect(() => {
    if (!isSignedIn) return;
    const look = async (event?: Event) => {
      if (document.visibilityState !== "visible" || getLunchMoneySync().isSyncing) return;
      const response = await callApi("/api/lunch-money").catch(() => null);
      if (!response?.ok) return;
      const connection = (await response.json()) as LunchMoneyConnection;
      const before = getLunchMoneySync();
      if (before.isSyncing) return;
      setLunchMoneySync({ connection });
      // Another device synced since.
      if (before.connection && (before.connection.lastSyncedAt !== connection.lastSyncedAt || event) && !hasUnsaved()) await catchUp();
    };
    void look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [isSignedIn, catchUp]);

  const retry = useCallback(async () => {
    if (isBusy.current || isDeviceForgotten()) return;
    if (agreed.current && !isSame(agreed.current, latest.current)) await push(true);
    else await catchUp();
  }, [push, catchUp]);

  useEffect(() => {
    if (status !== "offline" || !failure || failure.at === null) return;
    const timer = window.setTimeout(() => {
      if (navigator.onLine) void retry();
      else window.addEventListener("online", retry, { once: true });
    }, Math.max(0, failure.at - Date.now()));
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, [status, failure, retry]);

  // Saving is quiet when it works
  return (
    <div role="status">
      {status === "offline" && (
        <p className={NOTE_CLASS}>
          <CloudOff className="size-3.5" aria-hidden />
          {failure?.status === 413 ? "Too much data to save at once" : "Not saved to your account yet"}
          {failure?.at === null && <button className="underline" onClick={() => {
            attempts.current = 0;
            void retry();
          }}>Try again</button>}
        </p>
      )}
      {/* The session ran out. Someone who never signed in has the button at the top. */}
      {status === "signed-out" && owner && (
        <Link href="/sign-in" className={cn(NOTE_CLASS, "outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring")}>
          <CloudOff className="size-3.5" aria-hidden /> Sign in again to keep saving
        </Link>
      )}
    </div>
  );
}
