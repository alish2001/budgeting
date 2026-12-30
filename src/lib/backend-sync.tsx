"use client";

import { useCallback, useEffect, useRef } from "react";
import Link from "next/link";
import { CloudOff } from "lucide-react";
import type { AppChanges, StoredState } from "@/backend/plan-store";
import { callApi } from "@/lib/api";
import { useBudget } from "@/lib/budget-context";
import { normalizePlan } from "@/lib/budget-normalize";
import { hasPlanData } from "@/lib/budget-plan";
import { isUntouchedSample } from "@/lib/sample-plan";
import { mergeSpending } from "@/lib/spending";
import { setSyncStatus as setStatus, useSyncStatus } from "@/lib/sync-status";

/** The revision this device last agreed on with the database. */
const SYNCED_KEY = "oversight-synced-revision";
const SAVE_AFTER_MS = 900;
const TRY_AGAIN_MS = 15_000;

/**
 * Keeps the plan in the database while the app keeps working from this device, so
 * it stays instant and carries on offline. When two devices disagree, the database's
 * version opens and this device's is kept as a saved plan: nothing is thrown away.
 */
export function BackendSync() {
  const { state: plan, savedBudgets, spending, isHydrated, openStored, saveCurrentBudget } = useBudget();
  const status = useSyncStatus();
  const latest = useRef({ plan, savedBudgets, spending });
  const agreed = useRef<{ plan?: typeof plan; savedBudgets?: typeof savedBudgets; spending?: typeof spending } | null>(null);
  const revision = useRef(0);
  const isBusy = useRef(false);

  useEffect(() => {
    latest.current = { plan, savedBudgets, spending };
  }, [plan, savedBudgets, spending]);

  const agree = useCallback((next: number) => {
    revision.current = next;
    window.localStorage.setItem(SYNCED_KEY, String(next));
  }, []);

  const pull = useCallback(async () => {
    const response = await callApi("/api/state").catch(() => null);
    if (!response) return setStatus("offline");
    if (response.status === 401) return setStatus("signed-out");
    if (!response.ok) return setStatus("offline");
    const stored = (await response.json()) as StoredState | null;
    const storedPlan = stored && normalizePlan(stored.currentPlan);
    if (!stored || !storedPlan) {
      // A new account starts with whatever is on this device.
      agreed.current = {};
      revision.current = 0;
      return setStatus("saving");
    }
    const here = latest.current;
    const isKnown = window.localStorage.getItem(SYNCED_KEY) === String(stored.revision);
    if (isKnown && agreed.current === null) {
      // Same version as last time, plus anything changed here while offline.
      agreed.current = {};
      agree(stored.revision);
      return setStatus("saving");
    }
    const isWorthKeeping = hasPlanData(here.plan) && !isUntouchedSample(here.plan);
    const kept = isWorthKeeping ? [saveCurrentBudget(`${here.plan.name ?? "Plan"} (from this device)`)] : [];
    const known = new Set(stored.savedBudgets.map(({ id }) => id));
    openStored({
      currentPlan: storedPlan,
      savedBudgets: [...kept, ...stored.savedBudgets, ...here.savedBudgets.filter(({ id }) => !known.has(id))],
      spending: mergeSpending(stored.spending, here.spending),
    });
    agreed.current = {};
    agree(stored.revision);
    setStatus("saving");
  }, [agree, openStored, saveCurrentBudget]);

  useEffect(() => {
    if (!isHydrated) return;
    const start = window.setTimeout(() => void pull(), 0);
    return () => window.clearTimeout(start);
  }, [isHydrated, pull]);

  const push = useCallback(async (isRetry = false) => {
    if (!agreed.current || isBusy.current) return;
    const now = latest.current;
    const changes: AppChanges = {};
    if (now.plan !== agreed.current.plan) changes.currentPlan = now.plan;
    if (now.savedBudgets !== agreed.current.savedBudgets) changes.savedBudgets = now.savedBudgets;
    if (now.spending !== agreed.current.spending) changes.spending = now.spending;
    if (Object.keys(changes).length === 0) return setStatus("saved");
    isBusy.current = true;
    // While offline, the note stays until a save has worked
    if (!isRetry) setStatus("saving");
    try {
      const response = await callApi("/api/state", { method: "PUT", body: { ...changes, revision: revision.current } });
      if (response.status === 409) {
        window.localStorage.removeItem(SYNCED_KEY);
        await pull();
      } else if (response.status === 401) setStatus("signed-out");
      else if (!response.ok) setStatus("offline");
      else {
        const saved = (await response.json()) as { revision: number; state?: StoredState };
        agreed.current = now;
        agree(saved.revision);
        const joined = saved.state && normalizePlan(saved.state.currentPlan);
        if (joined && latest.current === now) openStored({ ...now, currentPlan: joined });
        setStatus(latest.current === now ? "saved" : "saving");
      }
    } catch {
      setStatus("offline");
    } finally {
      isBusy.current = false;
    }
  }, [agree, openStored, pull]);

  // Also runs when a save ends, for whatever changed while it was on its way.
  useEffect(() => {
    if (status !== "saving" && status !== "saved") return;
    const timer = window.setTimeout(() => void push(), SAVE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [plan, savedBudgets, spending, status, push]);

  useEffect(() => {
    if (status !== "offline") return;
    let isTrying = false;
    const retry = async () => {
      if (isTrying) return;
      isTrying = true;
      // Nothing agreed on yet means the app opened offline
      await (agreed.current ? push(true) : pull());
      isTrying = false;
    };
    const timer = window.setInterval(() => void retry(), TRY_AGAIN_MS);
    window.addEventListener("online", retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [status, push, pull]);

  // Saving is quiet when it works
  if (status === "signed-out")
    return (
      <Link
        href="/rewind"
        className="fixed bottom-4 left-4 z-40 hidden h-9 items-center gap-2 rounded-full px-3 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:inline-flex"
      >
        <CloudOff className="size-3.5" aria-hidden /> Sign in to keep this everywhere
      </Link>
    );
  return (
    <div role="status">
      {status === "offline" && (
        <p className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 z-40 inline-flex h-9 items-center gap-2 rounded-full border border-border bg-popover px-3 text-xs text-muted-foreground md:bottom-4">
          <CloudOff className="size-3.5" aria-hidden /> Not saved to your account yet
        </p>
      )}
    </div>
  );
}
