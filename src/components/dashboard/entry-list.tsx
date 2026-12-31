"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { TransactionRow } from "@/components/dashboard/transaction-row";
import { nameDay } from "@/lib/days";
import type { Entry } from "@/lib/overview";
import { formatMoney } from "@/lib/utils";

/** Drawn at once. A year can hold thousands, so the rest follow as the end comes near. */
const AT_ONCE = 60;

function useMore(count: number) {
  const [shown, setShown] = useState(AT_ONCE);
  const endRef = useRef<HTMLDivElement>(null);
  const hasMore = shown < count;
  useEffect(() => {
    if (!endRef.current || !hasMore) return;
    const observer = new IntersectionObserver(
      ([{ isIntersecting }]) => isIntersecting && setShown((now) => now + AT_ONCE),
      { rootMargin: "600px 0px" },
    );
    observer.observe(endRef.current);
    return () => observer.disconnect();
    // Looks again after each batch, in case the end is still in reach
  }, [hasMore, shown]);
  return { shown, end: hasMore && <div ref={endRef} aria-hidden="true" className="h-12" /> };
}

/** Everything that happened, newest first, a day at a time. */
export function RecentList({ entries }: { entries: Entry[] }) {
  const { shown, end } = useMore(entries.length);
  const days = useMemo(() => {
    const all = Map.groupBy(entries, ({ transaction }) => transaction.date);
    let from = 0;
    return [...all].map(([date, list]) => {
      const spent = list.reduce((sum, { kind, amount }) => sum + (kind === "spending" || kind === "unsorted" ? Math.round(amount * 100) : 0), 0);
      const day = { date, list, from, spent: spent / 100 };
      from += list.length;
      return day;
    });
  }, [entries]);

  return (
    <div>
      {days.filter(({ from }) => from < shown).map(({ date, list, from, spent }) => (
        <section key={date} aria-label={nameDay(date)} className="pt-5 first:pt-2">
          <h3 className="flex justify-between gap-4 pb-1 text-xs text-muted-foreground">
            {nameDay(date)}
            {list.length > 1 && spent > 0 && <span className="tabular-nums">{formatMoney(spent)}</span>}
          </h3>
          <ul>
            {list.slice(0, shown - from).map((entry) => (
              <li key={entry.transaction.id}><TransactionRow entry={entry} /></li>
            ))}
          </ul>
        </section>
      ))}
      {end}
    </div>
  );
}

/** The same lines where days don't matter as much, with the day on each. */
export function EntryList({ entries, className }: { entries: Entry[]; className?: string }) {
  const { shown, end } = useMore(entries.length);
  return (
    <div className={className}>
      <ul>
        {entries.slice(0, shown).map((entry) => (
          <li key={entry.transaction.id}><TransactionRow entry={entry} showsDay /></li>
        ))}
      </ul>
      {end}
    </div>
  );
}
