"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Cloud, CloudOff } from "lucide-react";
import type { AppChanges, StoredState } from "@/backend/plan-store";
import { useBudget } from "@/lib/budget-context";
import { normalizePlan } from "@/lib/budget-normalize";
import { hasPlanData } from "@/lib/budget-plan";
import { isUntouchedSample } from "@/lib/sample-plan";
import { mergeSpending } from "@/lib/spending";

/** Off unless the site is built for a database, so nothing changes without one. */
export const HAS_BACKEND = process.env.NEXT_PUBLIC_BACKEND === "on";

/** The revision this device last agreed on with the database. */
const SYNCED_KEY = "oversight-synced-revision";
const SAVE_AFTER_MS = 900;

type Status = "checking" | "signed-out" | "saved" | "saving" | "offline";

const LABELS: Record<Status, string> = {
  checking: "Checking your account",
  "signed-out": "Sign in to keep this everywhere",
  saved: "Saved to your account",
  saving: "Saving",
  offline: "Offline. Changes are kept here",
};

/**
 * Keeps the plan in the database while the app keeps working from this device, so
 * it stays instant and carries on offline. When two devices disagree, the database's
 * version opens and this device's is kept as a saved plan: nothing is thrown away.
 */
export function BackendSync() {
  const { state: plan, savedBudgets, spending, isHydrated, openStored, saveCurrentBudget } = useBudget();
  const [status, setStatus] = useState<Status>("checking");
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
    const response = await fetch("/api/state").catch(() => null);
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

  const push = useCallback(async () => {
    if (!agreed.current || isBusy.current) return;
    const now = latest.current;
    const changes: AppChanges = {};
    if (now.plan !== agreed.current.plan) changes.currentPlan = now.plan;
    if (now.savedBudgets !== agreed.current.savedBudgets) changes.savedBudgets = now.savedBudgets;
    if (now.spending !== agreed.current.spending) changes.spending = now.spending;
    if (Object.keys(changes).length === 0) return setStatus("saved");
    isBusy.current = true;
    setStatus("saving");
    try {
      const response = await fetch("/api/state", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...changes, revision: revision.current }),
      });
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
    if (status === "checking" || status === "signed-out") return;
    const timer = window.setTimeout(() => void push(), status === "offline" ? 15_000 : SAVE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [plan, savedBudgets, spending, status, push]);

  const Icon = status === "offline" || status === "signed-out" ? CloudOff : Cloud;
  const className =
    "fixed bottom-4 left-4 z-40 hidden h-9 items-center gap-2 rounded-full px-3 text-xs text-muted-foreground outline-none md:inline-flex";
  return status === "signed-out" ? (
    <Link href="/rewind" className={`${className} hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring`}>
      <Icon className="size-3.5" aria-hidden /> {LABELS[status]}
    </Link>
  ) : (
    <p role="status" className={className}>
      <Icon className="size-3.5" aria-hidden /> {LABELS[status]}
    </p>
  );
}
