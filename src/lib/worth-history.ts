import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createRemoteSource } from "@/backend/money-source";
import type { Group, WorthPoint } from "@/backend/queries";
import { useOwner } from "@/lib/account";
import { getAssets, getNetWorth, getUnlisted } from "@/lib/assets";
import { localToday } from "@/lib/bank-csv";
import { getTotalOwed } from "@/lib/debt";
import { HAS_BACKEND } from "@/lib/has-backend";
import type { DaySpan } from "@/lib/spending";
import type { AssetKind, BudgetPlan } from "@/types/budget";

const GROUP_OF: Record<AssetKind, Group> = {
  cash: "cash", invested: "investments", retirement: "investments", home: "home", vehicle: "vehicles", other: "other",
};
/** Enough for a smooth line, whatever the span. */
const POINTS = 120;

/** What the plan says is owned and owed right now. */
export function getWorthNow(plan: BudgetPlan): WorthPoint {
  const groups: WorthPoint["groups"] = {};
  const add = (group: Group, value: number) => {
    if (value !== 0) groups[group] = (groups[group] ?? 0) + value;
  };
  for (const { kind, value } of getAssets(plan)) add(GROUP_OF[kind], value);
  add("other", getUnlisted(plan));
  add("debts", -getTotalOwed(plan));
  return { on: localToday(), total: getNetWorth(plan), groups };
}

let version = 0;
const listeners = new Set<() => void>();
const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
};
/** Somebody said what happened before, so the line looks different now. */
export function forgetWorthHistory(): void {
  version += 1;
  listeners.forEach((listener) => listener());
}

/** Goes up each time the past was changed from outside the page that shows it. */
export const useWorthVersion = () => useSyncExternalStore(subscribe, () => version, () => 0);

/** Net worth through a span, oldest first. Only an account remembers it, so without one it’s null. */
export function useWorthHistory(span: DaySpan, now: WorthPoint): WorthPoint[] | null {
  const owner = useOwner();
  const ownerId = HAS_BACKEND ? owner?.id : undefined;
  const { since, until } = span;
  const today = localToday();
  const [history, setHistory] = useState<{ key: string; points: WorthPoint[] } | null>(null);
  const changes = useWorthVersion();
  const key = `${ownerId}|${since}|${until}|${changes}`;

  useEffect(() => {
    if (!ownerId || since > today) return;
    let isWanted = true;
    const days = (Date.parse(today) - Date.parse(since)) / 86_400_000;
    createRemoteSource()
      .history({ since, stepDays: Math.max(1, Math.round(days / POINTS)) })
      .then(
        (points) => isWanted && setHistory({ key, points: points.filter(({ on }) => on <= until) }),
        // The page is whole without it: today’s figure comes from the plan
        () => isWanted && setHistory({ key, points: [] }),
      );
    return () => {
      isWanted = false;
    };
  }, [ownerId, since, until, today, key]);

  return useMemo(() => {
    if (!ownerId || history?.key !== key) return null;
    // The plan can be a moment ahead of what the account last heard. When they agree, the
    // account's says more: it tells coins from other investments
    const last = history.points.at(-1);
    const isBehind = until >= today && !(last?.on === now.on && Math.abs(last.total - now.total) < 1);
    const points = isBehind ? [...history.points.filter(({ on }) => on < now.on), now] : history.points;
    return points.length > 1 ? points : null;
  }, [ownerId, history, key, until, today, now]);
}

