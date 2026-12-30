"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useReducedMotion } from "framer-motion";
import { Pause, Play, Plus } from "lucide-react";
import type { MoneySource } from "@/backend/money-source";
import type { AccountFacts, HoldingRow, Moment, PastPurchase, PriceGap, WorthPoint } from "@/backend/queries";
import { Segmented } from "@/components/dashboard/segmented";
import { HoldingsList, type Angle } from "@/components/rewind/holdings-list";
import { LookInside } from "@/components/rewind/look-inside";
import type { PageSource } from "@/components/rewind/page-database";
import { PurchaseDialog } from "@/components/rewind/purchase-dialog";
import { GROUPS, WorthChart } from "@/components/rewind/worth-chart";
import { Button } from "@/components/ui/button";
import { formatWholeMoney } from "@/lib/utils";

const PLAY_MS = 9000;
const POINTS = 520;
const DAY = 86_400_000;

const monthOf = (day: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

function daysBefore(day: string, years: number): string {
  return `${Number(day.slice(0, 4)) - years}${day.slice(4)}`.replace("-02-29", "-02-28");
}

interface RewindProps {
  source: MoneySource | PageSource;
  today: string;
  isSample: boolean;
}

/** Net worth as something to move through: pick a day, and see what you had and where. */
export function Rewind({ source, today, isSample }: RewindProps) {
  const [points, setPoints] = useState<WorthPoint[]>([]);
  const [moments, setMoments] = useState<Moment[]>([]);
  const [gaps, setGaps] = useState<PriceGap[]>([]);
  const [facts, setFacts] = useState<AccountFacts[]>([]);
  const [index, setIndex] = useState(0);
  const [holdings, setHoldings] = useState<{ on: string; rows: HoldingRow[] } | null>(null);
  const [angle, setAngle] = useState<Angle>("asset");
  const [isPlaying, setIsPlaying] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [problem, setProblem] = useState("");
  const reducesMotion = useReducedMotion();

  const load = useCallback(async (from?: string) => {
    const [found, about] = await Promise.all([source.moments(), source.facts()]);
    const earliest = [daysBefore(today, 10), found[0]?.on, from].filter((day) => day !== undefined).sort()[0];
    const stepDays = Math.max(1, Math.round((Date.parse(today) - Date.parse(earliest)) / DAY / POINTS));
    const history = await source.history({ since: earliest, stepDays });
    // After the history, which may have fetched prices.
    setGaps(await source.priceGaps());
    setMoments(found);
    setFacts(about);
    setPoints(history);
    setIndex(Math.max(0, history.length - 1));
    setHoldings(null);
    setIsLoaded(true);
  }, [source, today]);

  useEffect(() => {
    const start = window.setTimeout(() => load().catch(() => setProblem("The database didn’t answer. Reload to try again.")), 0);
    return () => window.clearTimeout(start);
  }, [load]);

  // Moving fast asks for many days. Only ever wait for one, then ask for the newest.
  const on = points[index]?.on;
  const wanted = useRef<string | undefined>(undefined);
  const isAsking = useRef(false);
  useEffect(() => {
    wanted.current = on;
    if (!on || isAsking.current || holdings?.on === on) return;
    isAsking.current = true;
    void (async () => {
      try {
        for (let day: string | undefined = on; day; day = wanted.current === day ? undefined : wanted.current) {
          setHoldings({ on: day, rows: await source.holdings({ on: day }) });
        }
      } catch {
        setProblem("The database didn’t answer. Reload to try again.");
      } finally {
        isAsking.current = false;
      }
    })();
  }, [on, source, holdings]);

  useEffect(() => {
    if (!isPlaying) return;
    let frame = 0;
    let began: number | null = null;
    const last = points.length - 1;
    const from = index >= last ? 0 : index;
    const move = (time: number) => {
      began ??= time;
      const share = Math.min(1, (time - began) / (PLAY_MS * (1 - from / last)));
      setIndex(Math.round(from + share * (last - from)));
      if (share < 1) frame = requestAnimationFrame(move);
      else setIsPlaying(false);
    };
    frame = requestAnimationFrame(move);
    return () => cancelAnimationFrame(frame);
    // Starts from wherever it is; moving along isn't a reason to start over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, points]);

  const point = points[index];
  const first = points[0];
  const isToday = index === points.length - 1;
  const workedOut = useMemo(() => {
    const rows = holdings?.rows ?? [];
    const size = (list: HoldingRow[]) => list.reduce((sum, { value }) => sum + Math.abs(value), 0);
    const all = size(rows);
    return all > 0 ? Math.round((size(rows.filter(({ isEstimate }) => isEstimate)) / all) * 100) : 0;
  }, [holdings]);

  const add = async (purchase: PastPurchase) => {
    await source.addPurchase(purchase);
    await load(purchase.boughtOn);
    if (!reducesMotion) {
      setIndex(0);
      setIsPlaying(true);
    }
  };

  if (problem) return <p role="alert" className="grid min-h-[70svh] place-items-center px-5 text-center">{problem}</p>;

  if (isLoaded && !point) {
    return (
      <div className="mx-auto flex min-h-[70svh] max-w-md flex-col items-center justify-center gap-4 px-5 text-center">
        <h1 className="font-serif text-3xl">Nothing to look back on yet</h1>
        <p className="text-muted-foreground">Add something you bought, or bring in your accounts with <code className="font-mono text-sm">bun run db lunch-money</code>.</p>
        <Button size="lg" onClick={() => setIsAdding(true)}>Add something you bought</Button>
        <PurchaseDialog isOpen={isAdding} onOpenChange={setIsAdding} today={today} onAdd={add} />
      </div>
    );
  }

  return (
    <main className="pb-24">
      <section aria-label="Net worth over time">
        <div className="mx-auto flex max-w-5xl flex-wrap items-end justify-between gap-x-6 gap-y-3 px-5 pb-4 pt-6 sm:px-8 sm:pt-10 [@media(max-height:500px)]:pb-2 [@media(max-height:500px)]:pt-0">
          <div className="min-w-0">
            <h1 className="text-sm text-muted-foreground">
              Net worth, {point ? (isToday ? "today" : monthOf(point.on)) : "loading"}
            </h1>
            <p className="mt-1 font-serif text-[clamp(2.5rem,9vw,5.5rem)] [@media(max-height:500px)]:text-[2.75rem] leading-none tracking-tight tabular-nums">
              {point ? formatWholeMoney(point.total) : "\u00a0"}
            </p>
            <p className="mt-3 [@media(max-height:500px)]:mt-1 min-h-5 text-sm text-muted-foreground tabular-nums">
              {point && first && (index > 0
                ? `${point.total >= first.total ? "Up" : "Down"} ${formatWholeMoney(Math.abs(point.total - first.total))} since ${monthOf(first.on)}`
                : "Where it starts")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="lg" onClick={() => setIsPlaying(!isPlaying)} disabled={points.length < 2} className="min-w-32 rounded-full">
              {isPlaying ? <Pause aria-hidden /> : <Play aria-hidden />}
              {isPlaying ? "Pause" : "Replay"}
            </Button>
            <Button size="lg" variant="outline" onClick={() => setIsAdding(true)} className="rounded-full">
              <Plus aria-hidden /> Add a past purchase
            </Button>
          </div>
        </div>
        <WorthChart points={points} moments={moments} index={index} onIndex={setIndex} onGrab={() => setIsPlaying(false)} />
        <ul aria-label="What the colors mean" className="mx-auto flex max-w-5xl flex-wrap gap-x-5 gap-y-1 px-5 pt-4 text-xs text-muted-foreground sm:px-8">
          {GROUPS.filter(({ id }) => points.some(({ groups }) => groups[id])).map(({ id, label, color }) => (
            <li key={id} className="flex items-center gap-2">
              <span aria-hidden className="size-2 rounded-full" style={{ background: color }} />
              {label}
              <span className="tabular-nums text-foreground">{formatWholeMoney(Math.abs(point?.groups[id] ?? 0))}</span>
            </li>
          ))}
        </ul>
        {gaps.length > 0 && (
          <ul aria-label="What isn’t counted" className="mx-auto max-w-5xl space-y-1 px-5 pt-3 text-xs text-muted-foreground sm:px-8">
            {gaps.map(({ asset, pricedFrom }) => (
              <li key={asset}>
                {pricedFrom ? `${asset} isn’t counted before ${monthOf(pricedFrom)}: there’s no earlier price for it` : `${asset} isn’t counted: there’s no price for it`}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mx-auto max-w-5xl space-y-14 px-5 pt-12 sm:px-8">
        <section aria-labelledby="held">
          <div className="flex flex-wrap items-end justify-between gap-4 pb-3">
            <div>
              <h2 id="held" className="font-serif text-2xl">{isToday ? "What you have" : `What you had in ${point ? monthOf(point.on) : ""}`}</h2>
              <p className="mt-1 min-h-5 text-sm text-muted-foreground">
                {workedOut > 0 && `${workedOut}% of this was worked out from what things cost and loan terms`}
              </p>
            </div>
            <Segmented label="Group by" value={angle} onChange={setAngle}
              options={[{ value: "asset", label: "By thing" }, { value: "account", label: "By account" }]} />
          </div>
          <HoldingsList rows={holdings?.rows ?? []} facts={facts} angle={angle} />
          {holdings?.rows.some(({ market }) => market === "coinmarketcap") && (
            // Their terms ask for the credit and the link.
            <p className="pt-4 text-xs text-muted-foreground">
              Coin prices from <a href="https://coinmarketcap.com" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">CoinMarketCap</a>
            </p>
          )}
        </section>

        {"sql" in source && <LookInside sql={source.sql} />}

        {isSample && (
          <p className="text-sm text-muted-foreground">
            This person, their prices and their accounts are made up. The database is real: it’s Postgres, running inside this
            page, and it forgets everything when you close it. <Link href="/" className="underline underline-offset-4 hover:text-foreground">Back to Oversight</Link>
          </p>
        )}
      </div>
      <PurchaseDialog isOpen={isAdding} onOpenChange={setIsAdding} today={today} onAdd={add} />
    </main>
  );
}
