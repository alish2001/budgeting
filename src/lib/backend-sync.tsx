"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { CloudOff } from "lucide-react";
import type { AppChanges, StoredState } from "@/backend/plan-store";
import { fetchPerson, useOwner } from "@/lib/account";
import { callApi } from "@/lib/api";
import { getMissing, getMonths, getScope, thisMonth } from "@/lib/date-range";
import { useAskedFlowSide, useDashboardView, useRange } from "@/lib/url-state";
import { askAccount, setAccountBooks, UNREACHABLE, type Loaded } from "@/lib/account-books";
import { BooksProblem } from "@/lib/assistant/books";
import { publishMonths, readAccount, readMonth, setAccountCount, setHistoryLoader, type MonthRows } from "@/lib/account-read";
import { clearLegacyBudget, useBudget, type Owed } from "@/lib/budget-context";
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
import { getBanksSync, readBanks, requestBankSync, setBanksSync, syncBanks, useBanksSync } from "@/lib/banks-sync";
import { isDue } from "@/lib/banks";
import { rebase, type Rebased } from "@/lib/rebase";
import { batches, isEmptyPatch, spendingPatch } from "@/lib/spending-patch";
import { applyDelta } from "@/lib/purchase-delta";
import { EMPTY_SPENDING, type Transaction } from "@/lib/spending";
import { NO_TAGS } from "@/lib/spending-tags";
import { setSaver, setSyncStatus as setStatus, useSyncStatus } from "@/lib/sync-status";
import { retryDelay } from "@/lib/save-retry";
import { markTourSeen } from "@/lib/tour-storage";
import { cn } from "@/lib/utils";
import type { BudgetPlan } from "@/types/budget";

const SAVE_AFTER_MS = 900;

/** A bank gathers its past in the background. Plaid usually has it within minutes; otherwise the next visit does. */
const CATCH_UP_AFTER_MS = [5_000, 15_000, 30_000, 60_000, 120_000, 240_000];

const SAVE_TRIES = 12;
const SAVE_WAIT_MS = 200;
const NOTE_CLASS =
  "fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 z-40 inline-flex h-9 items-center gap-2 rounded-full border border-border bg-popover px-3 text-xs text-muted-foreground md:bottom-4";

const seenIn = (plan: BudgetPlan) => Object.fromEntries(getWorths(plan).map(({ id, value }) => [id, value]));
const isSame = (a: Partial<Rebased>, b: Rebased) =>
  a.plan === b.plan && a.savedBudgets === b.savedBudgets && a.spending === b.spending;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function BackendSync() {
  const { state: plan, savedBudgets, spending, isHydrated, openStored, owed, followAccount, settleOwed } = useBudget();
  const status = useSyncStatus();
  const owner = useOwner();
  const lunchMoney = useLunchMoneySync();
  const banks = useBanksSync();
  const bankTries = useRef(0);
  const view = useDashboardView();
  const range = useRange();
  const isPlanOnly = useAskedFlowSide() === "planned" && view === "flow";
  const scope = typeof location !== "undefined" && location.pathname === "/wrapped"
    ? "all"
    // The plan's own flow needs no purchases
    : getScope(isPlanOnly ? thisMonth() : range);
  const wanted = useRef(scope);
  const loaded = useRef(new Set<string>());
  /** Single purchases that are here without the rest of their month. */
  const strays = useRef(new Set<string>());
  const navigation = useRef(scope);
  useEffect(() => { wanted.current = navigation.current = scope; }, [scope]);
  const latest = useRef<Rebased>({ plan, savedBudgets, spending });
  /** Undone or redone here, and still to be done in the database. */
  const owing = useRef<Owed[]>(owed);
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
    owing.current = owed;
    if (!isHydrated) return;
    if (!hasOpened.current) {
      hasOpened.current = true;
      opened.current = latest.current;
      return;
    }
    const from = agreed.current ?? opened.current;
    if (from && !(isSame(from, latest.current) && owed.length === 0) && !isDeviceForgotten()) setUnsaved(true);
  }, [plan, savedBudgets, spending, owed, isHydrated]);

  /** Whether the database has everything that's here. */
  const isInStep = useCallback(() => agreed.current !== null && isSame(agreed.current, latest.current) && owing.current.length === 0, []);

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
    getMonths(requested).forEach((month) => loaded.current.add(month));
    latest.current = visible;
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
    const changing = getMissing(requested, loaded.current) !== null;
    const result = await readAccount(requested, changing ? undefined : revision.current).catch(() => new Response(null, { status: 503 }));
    if (isDeviceForgotten()) return;
    if (result instanceof Response) {
      if (result.status === 304) return setStatus("saving");
      if (result.status === 401) return setStatus("signed-out");
      return fail(result);
    }

    const stored = result;
    // Undone while this was being read: that has to reach the database first
    if (owing.current.length > 0 && !(stored?.revision === revision.current)) return setStatus("saving");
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
    loaded.current = new Set(getMonths(requested));
    strays.current.clear();
    latest.current = next;
    agree(stored.revision, theirs);
    if (next === theirs) { setUnsaved(false); clearLegacyBudget(); }
    openStored({ currentPlan: next.plan, savedBudgets: next.savedBudgets, spending: next.spending });
    setStatus("saving");
  }, [agree, extendHistory, fail, openStored]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!isDeviceForgotten() && agreed.current && !isInStep()) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isInStep]);

  useEffect(() => {
    if (!isHydrated) return;
    const start = window.setTimeout(() => void pull(), 0);
    return () => window.clearTimeout(start);
  }, [isHydrated, pull]);

  /** Sends what is different from what the database has. Never two at a time. */
  const send = useCallback(async (now: Rebased): Promise<"saved" | "conflict" | "failed"> => {
    if (!agreed.current) return "failed";
    const changes: AppChanges = {};
    if (now.plan !== agreed.current.plan) changes.currentPlan = now.plan;
    if (now.savedBudgets !== agreed.current.savedBudgets) changes.savedBudgets = now.savedBudgets;
    const { spending: before = EMPTY_SPENDING } = agreed.current;
    // Leaving tags out would leave them alone, so taking them all away is said out loud.
    const isUntagged = !now.spending.tags && before.tags;
    const delta = now.spending === agreed.current.spending ? null : spendingPatch(before, isUntagged ? { ...now.spending, tags: NO_TAGS } : now.spending);
    const creating = !agreed.current.plan;
    if (Object.keys(changes).length === 0 && !creating && (!delta || isEmptyPatch(delta))) {
      agree(revision.current, now);
      return "saved";
    }
    try {
      const seen = agreed.current.plan ? seenIn(agreed.current.plan) : undefined;
      let first = true;
      let joined: BudgetPlan | null = null;
      for (const patch of delta ? batches(delta) : [undefined]) {
        const body = { ...(first ? changes : {}), scoped: true, revision: revision.current, patch, seen: first && changes.currentPlan ? seen : undefined };
        const response = await callApi("/api/state", { method: "PUT", body });
        if (response.status === 409) return "conflict";
        if (response.status === 401) {
          setStatus("signed-out");
          return "failed";
        }
        if (!response.ok) {
          fail(response);
          return "failed";
        }
        const saved = (await response.json()) as { revision: number; currentPlan?: BudgetPlan; state?: StoredState };
        revision.current = saved.revision;
        if (first) joined = normalizePlan(saved.currentPlan ?? saved.state?.currentPlan);
        first = false;
      }
      const next = joined && latest.current === now ? { ...now, plan: joined } : now;
      if (delta) setAccountCount((storedCount) => storedCount + now.spending.transactions.length - before.transactions.length);
      agree(revision.current, next);
      if (next !== now) {
        latest.current = next;
        openStored({ currentPlan: next.plan, savedBudgets: next.savedBudgets, spending: next.spending });
      }
      if (creating) clearLegacyBudget();
      return "saved";
    } catch {
      fail();
      return "failed";
    }
  }, [agree, fail, openStored]);

  /** What the page would like to hear about. */
  const getLoaded = useCallback((): Loaded => ({ months: [...loaded.current], ids: loaded.current.has("all") ? [] : [...strays.current] }), []);

  /**
   * Has the database take back, or do again, what it changed by itself. The page shows it
   * already. First everything from before that has to arrive, and the plan as it is now, so
   * that every place a purchase goes back to is there again.
   */
  const settleNext = useCallback(async (): Promise<boolean> => {
    const [next] = owing.current;
    if (await send({ ...latest.current, spending: next.from }) === "failed") return false;
    const { changes, isUndo } = next;
    const done = await askAccount({ do: "undo", changes, isUndo, revision: revision.current, loaded: getLoaded() }).catch(() => undefined);
    if (done === undefined) {
      fail();
      return false;
    }
    // Something else is being saved there this very moment
    if (done === null) return pause(SAVE_WAIT_MS).then(() => true);
    const word = isUndo ? "undone" : "redone";
    if (done.isGone) {
      flushSync(() => settleOwed(next, null, `That was too long ago to be ${word}`));
      return true;
    }
    const known = agreed.current as Rebased;
    agree(done.before === null ? revision.current : done.revision, { ...known, spending: applyDelta(known.spending, done.delta) });
    flushSync(() => settleOwed(next, done.delta, done.kept > 0
      ? `${done.kept.toLocaleString("en-CA")} changed again since, so ${done.kept === 1 ? "that one wasn’t" : "those weren’t"} ${word}` : undefined));
    await pause(0);
    // Somebody else changed something in between
    if (done.before === null) await pull();
    return true;
  }, [send, getLoaded, fail, settleOwed, agree, pull]);

  /** Until the database has everything that's here. Whoever calls it has the account to themselves. */
  const getInStep = useCallback(async (): Promise<boolean> => {
    for (let tries = 0; tries < SAVE_TRIES; tries++) {
      if (!agreed.current) return false;
      if (owing.current.length > 0) {
        if (!await settleNext()) return false;
      } else if (isInStep()) {
        setUnsaved(false);
        setStatus("saved");
        return true;
      }
      else {
        const sent = await send(latest.current);
        if (sent === "failed") return false;
        if (sent === "conflict") {
          await pull();
          if (attempts.current) return false;
        }
      }
      // What was opened just now takes a moment to be noticed
      await pause(0);
    }
    return isInStep();
  }, [send, settleNext, isInStep, pull]);

  const push = useCallback(async (isRetry = false) => {
    if (!agreed.current || isBusy.current || isDeviceForgotten()) return;
    if (isInStep()) {
      setUnsaved(false);
      return setStatus("saved");
    }
    isBusy.current = true;
    // While offline, the note stays until a save has worked
    if (!isRetry) setStatus("saving");
    try {
      if (owing.current.length > 0) {
        if (!await settleNext()) return;
      } else {
        const sent = await send(latest.current);
        if (sent === "conflict") return await pull();
        if (sent === "failed") return;
      }
      if (isInStep()) setUnsaved(false);
      setStatus(isInStep() ? "saved" : "saving");
    } finally {
      isBusy.current = false;
    }
  }, [send, settleNext, isInStep, pull]);

  // Signing out waits for this
  useEffect(() => {
    setSaver(async () => {
      if (status === "offline" && (failure?.status !== undefined || !navigator.onLine)) return false;
      for (let tries = 0; tries < SAVE_TRIES && !isInStep(); tries++) {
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
        if (!isInStep()) await pause(SAVE_WAIT_MS);
      }
      return isInStep();
    });
    return () => setSaver(null);
  }, [push, pull, isInStep, status, failure]);

  // Also runs when a save ends, for whatever changed while it was on its way.
  useEffect(() => {
    if (status !== "saving" && status !== "saved") return;
    const timer = window.setTimeout(() => void push(), SAVE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [plan, savedBudgets, spending, owed, status, push]);

  /** Does something with the account while nothing else is on its way there. */
  const alone = useCallback(async <Result,>(work: () => Promise<Result>): Promise<Result> => {
    while (isBusy.current) await pause(50);
    isBusy.current = true;
    try {
      return await work();
    } finally {
      isBusy.current = false;
    }
  }, []);

  /** Reads what the database has now, once nothing is on its way there. */
  const catchUp = useCallback(() => alone(pull), [alone, pull]);

  const requests = useRef(new Map<string, ReturnType<typeof readMonth>>());
  const [retryMonth, setRetryMonth] = useState(0);
  useEffect(() => {
    if ((status !== "saved" && status !== "saving") || !scope || lunchMoney.isSyncing) return;
    const missing = getMissing(scope, loaded.current);
    if (!missing) return;
    const base = agreed.current;
    if (!base?.plan || !isInStep()) return;
    if (scope === "all") {
      if (status === "saved") void catchUp();
      return;
    }

    // Navigation uses the existing authenticated token. Only a revision conflict
    // requires another account snapshot. Reuse a pending read on quick back/forward.
    const version = revision.current;
    const key = version + "/" + missing;
    const pending = requests.current;
    const current = () => !isDeviceForgotten() && revision.current === version && navigation.current === scope;
    let active = true;
    const retry = () => {
      publishMonths(loaded.current);
      setRetryMonth(n => n + 1);
    };
    const load = async () => {
      const request = pending.get(key) ?? readMonth(missing, version, current).finally(() => pending.delete(key));
      pending.set(key, request);
      const result = await request.catch(() => new Response(null, { status: 503 }));
      if (!result || !active || !current()) return;
      // Serialize publication with assistant changes and undo. An edit may
      // have committed since the read began, so recheck inside the lock.
      await alone(async () => {
        if (!active || !current() || agreed.current !== base || !isInStep()) return;
        if (result instanceof Response) {
          if (result.status === 409) return pull();
          if (result.status === 401) return setStatus("signed-out");
          publishMonths(loaded.current, { month: scope, retry });
          return;
        }
        extendHistory(missing, result, base as Rebased, latest.current);
      });
    };
    void load();
    return () => { active = false; };
  }, [status, scope, catchUp, extendHistory, lunchMoney.isSyncing, retryMonth, plan, spending, savedBudgets, owed, isInStep, alone, pull]);

  /** Has another part of the purchases here: a month, several, or "all". */
  const load = useCallback(async (part: string): Promise<boolean> => {
    const isHere = () => getMissing(part, loaded.current) === null;
    const previous = wanted.current;
    for (let tries = 0; tries < 3 && !isHere(); tries++) {
      wanted.current = part;
      try {
        await catchUp();
      } finally {
        if (wanted.current === part) wanted.current = previous;
      }
      // Wait for React to publish the new context to the assistant.
      await pause(0);
      if (attempts.current) break;
    }
    return isHere();
  }, [catchUp]);

  useEffect(() => {
    setHistoryLoader({ load: () => load("all") });
    return () => setHistoryLoader(null);
  }, [load]);

  // What the assistant asks and changes happens in the database, with everything from here in it
  useEffect(() => {
    const inStep = <Result,>(work: () => Promise<Result>) => alone(async () => {
      if (!await getInStep()) throw new BooksProblem(UNREACHABLE);
      return work();
    });
    /** Again after reading what somebody else changed there. */
    const insist = async <Result,>(ask: () => Promise<Result | null>): Promise<Result> => {
      for (let tries = 0; tries < 3; tries++) {
        const answer = await inStep(ask);
        if (answer) return answer;
        await catchUp();
      }
      throw new BooksProblem("Something else keeps changing the account just now. Try again in a moment.");
    };
    const followRows = (rows: Transaction[], names: Record<string, string[]>) => {
      const extend = (state: Rebased): Rebased => {
        const known = new Set(state.spending.transactions.map(({ id }) => id));
        return { ...state, spending: {
          ...state.spending, names: { ...names, ...state.spending.names },
          transactions: [...state.spending.transactions, ...rows.filter(({ id }) => !known.has(id))],
        } };
      };
      const before = agreed.current as Rebased;
      const next = extend(before);
      latest.current = isSame(before, latest.current) ? next : extend(latest.current);
      agree(revision.current, next);
      for (const { id } of rows) strays.current.add(id);
      const { plan: currentPlan, ...rest } = latest.current;
      flushSync(() => openStored({ currentPlan, ...rest }, undefined, true));
    };
    setAccountBooks({
      look: (question) => insist(() => askAccount({ do: "look", ...question })),
      summarize: () => insist(() => askAccount({ do: "summary" })),
      prepare: (change) => insist(() => askAccount({ do: "prepare", change })),
      carryOut: async (change, label) => {
        const id = crypto.randomUUID();
        const { left } = await insist(async () => {
          const done = await askAccount({ do: "change", id, revision: revision.current, change, loaded: getLoaded() });
          if (!done) return null;
          const before = agreed.current as Rebased;
          const next = { ...before, spending: applyDelta(before.spending, done.delta) };
          agree(done.before === null ? revision.current : done.revision, next);
          flushSync(() => followAccount(id, label, before.spending, done.delta));
          await pause(0);
          // It had arrived before, and somebody changed something since
          if (done.before === null) await pull();
          return done;
        });
        return left;
      },
      bring: async (ids) => {
        const known = new Set(latest.current.spending.transactions.map((row) => row.id));
        const wanted = ids.filter((id) => !known.has(id));
        if (wanted.length === 0) return;
        await insist(async () => {
          const found = await askAccount({ do: "rows", ids: wanted });
          if (!found || found.revision !== revision.current) return null;
          followRows(found.transactions, found.names);
          await pause(0);
          return found;
        });
      },
      openMonth: async (month) => {
        if (!await load(month)) throw new BooksProblem(UNREACHABLE);
      },
      finish: () => inStep(async () => undefined),
      reread: catchUp,
    });
    return () => setAccountBooks(null);
  }, [alone, getInStep, catchUp, agree, openStored, getLoaded, followAccount, pull, load]);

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
    if (!isInStep()) return;
    // One source at a time, so each finds what the other brought
    if (lunchMoney.isWanted && !banks.isSyncing) void syncLunchMoney();
  }, [status, lunchMoney, banks.isSyncing, isInStep, syncLunchMoney]);

  useEffect(() => {
    const { wanted, isSyncing, state } = banks;
    if (status !== "saved" || !wanted || isSyncing || !state || lunchMoney.isSyncing || lunchMoney.isWanted || !isInStep()) return;
    const read = async () => {
      setBanksSync({ isSyncing: true, wanted: null, isLoud: wanted === "now", isUnreachable: false });
      try {
        const answer = await syncBanks(wanted === "lazy");
        if (answer.hasChanged) await catchUp();
        setBanksSync({ state: answer.state });
      } catch {
        setBanksSync({ isUnreachable: wanted === "now" });
      } finally {
        setBanksSync({ isSyncing: false });
      }
    };
    void read();
  }, [status, banks, lunchMoney, isInStep, catchUp]);

  const isCatchingUp = banks.state?.banks.some((bank) => bank.isCatchingUp && isDue(bank)) ?? false;
  useEffect(() => {
    if (!isCatchingUp) {
      bankTries.current = 0;
      return;
    }
    if (banks.isSyncing || bankTries.current >= CATCH_UP_AFTER_MS.length) return;
    const timer = window.setTimeout(() => {
      bankTries.current += 1;
      requestBankSync("lazy");
    }, CATCH_UP_AFTER_MS[bankTries.current]);
    return () => window.clearTimeout(timer);
  }, [isCatchingUp, banks.isSyncing]);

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
    /** Banks follow by themselves, as asking them is cheap. Only once it has been a while. */
    const lookAtBanks = async () => {
      const { state, isSyncing } = getBanksSync();
      if (document.visibilityState !== "visible" || isSyncing || (state && !state.banks.some((bank) => isDue(bank)))) return;
      if (!state) await readBanks().catch(() => undefined);
      if (getBanksSync().state?.banks.some((bank) => isDue(bank))) requestBankSync("lazy");
    };
    void look();
    void lookAtBanks();
    document.addEventListener("visibilitychange", lookAtBanks);
    document.addEventListener("visibilitychange", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      document.removeEventListener("visibilitychange", lookAtBanks);
    };
  }, [isSignedIn, catchUp]);

  const retry = useCallback(async () => {
    if (isBusy.current || isDeviceForgotten()) return;
    if (agreed.current && !isInStep()) await push(true);
    else await catchUp();
  }, [push, catchUp, isInStep]);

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
