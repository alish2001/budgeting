"use client";

import { useCallback, useDeferredValue, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useReducedMotion } from "framer-motion";
import { Pause, Play, Plus } from "lucide-react";
import type { MoneySource } from "@/backend/money-source";
import type { Past, PastRef } from "@/backend/past";
import type { HoldingRow } from "@/backend/queries";
import { Segmented } from "@/components/dashboard/segmented";
import { HoldingsList, type Angle } from "@/components/rewind/holdings-list";
import { LookInside } from "@/components/rewind/look-inside";
import type { PageSource } from "@/components/rewind/page-database";
import { PastDialog } from "@/components/rewind/past-dialog";
import { RewindLoading } from "@/components/rewind/rewind-loading";
import { holdingsAt, stepOf, toPoints } from "@/components/rewind/series";
import { GROUPS, WorthChart } from "@/components/rewind/worth-chart";
import { Button } from "@/components/ui/button";
import { noteRewound, useStage, type RewoundPast } from "@/lib/assistant/stage";
import { formatWholeMoney } from "@/lib/utils";
import { useWorthVersion } from "@/lib/worth-history";

const PLAY_MS = 9000;
/** Going to a day that was asked for. */
const GLIDE_MS = 700;

const monthOf = (day: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

interface RewindProps {
  source: MoneySource | PageSource;
  today: string;
  isSample: boolean;
}

/** Net worth as something to move through: pick a day, and see what you had and where. */
export function Rewind({ source, today, isSample }: RewindProps) {
  const [past, setPast] = useState<RewoundPast | null>(null);
  const [index, setIndex] = useState(0);
  const [angle, setAngle] = useState<Angle>("asset");
  const [isPlaying, setIsPlaying] = useState(false);
  const [form, setForm] = useState<{ isOpen: boolean; editing: Past | null; ref: PastRef | null; count: number }>({ isOpen: false, editing: null, ref: null, count: 0 });
  const [problem, setProblem] = useState("");
  const reducesMotion = useReducedMotion();
  const points = useMemo(() => (past ? toPoints(past.days, past.holdings) : []), [past]);
  const { moments = [], gaps = [], facts = [] } = past ?? {};

  /** All of it at once. Looking at another day after this needs nothing from the server. */
  const load = useCallback(async () => {
    const found = await source.rewind();
    setPast(found);
    return found;
  }, [source]);

  useEffect(() => {
    const start = window.setTimeout(() => source.rewind().then((found) => {
      setPast(found);
      setIndex(Math.max(0, found.days.length - 1));
    }).catch(() => setProblem("The database didn’t answer. Reload to try again.")), 0);
    return () => window.clearTimeout(start);
  }, [source]);

  // The chart keeps up with the finger; the list follows when there's time.
  const listed = useDeferredValue(index);
  const rows = useMemo(() => holdingsAt(past?.holdings ?? [], listed), [past, listed]);
  const current = useMemo(() => holdingsAt(past?.holdings ?? [], (past?.days.length ?? 0) - 1), [past]);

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
    const size = (list: HoldingRow[]) => list.reduce((sum, { value }) => sum + Math.abs(value), 0);
    const all = size(rows);
    return all > 0 ? Math.round((size(rows.filter(({ isEstimate }) => isEstimate)) / all) * 100) : 0;
  }, [rows]);

  const openForm = (editing: Past | null = null, ref: PastRef | null = null) => setForm(({ count }) => ({ isOpen: true, editing, ref, count: count + 1 }));
  const openPast = async ({ accountId, assetId }: PastRef) => {
    setIsPlaying(false);
    const found = await source.past({ accountId, assetId }).catch(() => null);
    if (found) openForm(found, { accountId, assetId });
  };

  /** Stays on the day that was being looked at, which can be another step by now. */
  const reload = async () => {
    const day = points[index]?.on ?? today;
    const { days } = await load();
    setIndex(stepOf(days, day));
  };
  const reloadLatest = useEffectEvent(() => void reload().catch(() => undefined));
  const version = useWorthVersion();
  const shownVersion = useRef(version);
  useEffect(() => {
    if (shownVersion.current === version) return;
    shownVersion.current = version;
    reloadLatest();
  }, [version]);

  // The assistant knows which day is on the screen, and can ask for another
  useEffect(() => noteRewound(point ? { day: point.on, total: point.total } : null), [point]);
  useEffect(() => () => noteRewound(null), []);
  const wanted = useStage("rewind");
  const goTo = useEffectEvent((day: string | undefined, onShown: (past: RewoundPast, step: number) => void) => {
    if (!past) return;
    const from = index;
    const to = day ? stepOf(past.days, day) : index;
    const lasts = reducesMotion || from === to ? 0 : GLIDE_MS;
    let frame = 0;
    let began: number | null = null;
    const move = (time: number) => {
      began ??= time;
      const share = lasts === 0 ? 1 : Math.min(1, (time - began) / lasts);
      setIsPlaying(false);
      setIndex(Math.round(from + (1 - (1 - share) ** 3) * (to - from)));
      if (share < 1) frame = requestAnimationFrame(move);
      else onShown(past, to);
    };
    frame = requestAnimationFrame(move);
    return () => cancelAnimationFrame(frame);
  });
  const isLoaded = past !== null;
  useEffect(() => {
    if (!wanted) return;
    if (problem) return wanted.onShown(null, 0);
    if (isLoaded) return goTo(wanted.day, wanted.onShown);
  }, [wanted, isLoaded, problem]);
  const save = async (changed: Past) => {
    await source.savePast(changed);
    await reload();
    if (!form.editing && !reducesMotion) {
      setIndex(0);
      setIsPlaying(true);
    }
  };
  const remove = async () => {
    if (form.ref) await source.removePast(form.ref);
    await reload();
  };
  const dialog = (
    <PastDialog
      key={form.count} isOpen={form.isOpen} onOpenChange={(isOpen) => setForm((before) => ({ ...before, isOpen }))} today={today} editing={form.editing}
      bareLoans={current.filter(({ accountKind, accountId }) => (accountKind === "loan" || accountKind === "mortgage")
        && !facts.find((about) => about.accountId === accountId)?.principal).map(({ account }) => account)}
      wholeAccounts={current.filter(({ accountKind, assetKind }) => (accountKind === "brokerage" || accountKind === "retirement") && assetKind === "currency").map(({ account }) => account)}
      fedThings={current.filter(({ accountKind, assetKind }) => (accountKind === "property" || accountKind === "vehicle") && assetKind === "currency").map(({ account }) => account)}
      onSave={save} onRemove={remove}
    />
  );

  if (problem) return <p role="alert" className="grid min-h-[70svh] place-items-center px-5 text-center">{problem}</p>;

  if (!past) return <RewindLoading />;

  if (!point) {
    return (
      <div className="mx-auto flex min-h-[70svh] max-w-md flex-col items-center justify-center gap-4 px-5 text-center">
        <h2 className="font-serif text-3xl">Nothing to look back on yet</h2>
        <p className="text-muted-foreground">Add something you bought or borrowed, or connect Lunch Money in <Link href="/?view=settings" className="underline underline-offset-4 hover:text-foreground">Settings</Link> to bring in your accounts.</p>
        <Button size="lg" onClick={() => openForm()}>Add to the past</Button>
        {dialog}
      </div>
    );
  }

  return (
    <div>
      <section aria-label="Net worth over time">
        <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-x-6 gap-y-3 px-4 pb-4 pt-6 sm:px-6 sm:pt-10 [@media(max-height:500px)]:pb-2 [@media(max-height:500px)]:pt-0">
          <div data-rewind-day className="min-w-0">
            <h2 className="text-sm text-muted-foreground">
              Net worth, {point ? (isToday ? "today" : monthOf(point.on)) : "loading"}
            </h2>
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
            <Button size="lg" variant="outline" onClick={() => openForm()} className="rounded-full">
              <Plus aria-hidden /> Add to the past
            </Button>
          </div>
        </div>
        <div className="mx-auto max-w-6xl sm:px-6">
          <WorthChart points={points} moments={moments} index={index} onIndex={setIndex} onGrab={() => setIsPlaying(false)} />
        </div>
        <ul aria-label="What the colors mean" className="mx-auto flex max-w-6xl flex-wrap gap-x-5 gap-y-1 px-4 pt-4 text-xs text-muted-foreground sm:px-6">
          {GROUPS.filter(({ id }) => points.some(({ groups }) => groups[id])).map(({ id, label, color }) => (
            <li key={id} className="flex items-center gap-2">
              <span aria-hidden className="size-2 rounded-full" style={{ background: color }} />
              {label}
              <span className="tabular-nums text-foreground">{formatWholeMoney(Math.abs(point?.groups[id] ?? 0))}</span>
            </li>
          ))}
        </ul>
        {gaps.length > 0 && (
          <ul aria-label="What isn’t counted" className="mx-auto max-w-6xl space-y-1 px-4 pt-3 text-xs text-muted-foreground sm:px-6">
            {gaps.map(({ asset, pricedFrom }) => (
              <li key={asset}>
                {pricedFrom ? `${asset} isn’t counted before ${monthOf(pricedFrom)}: there’s no earlier price for it` : `${asset} isn’t counted: there’s no price for it`}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mx-auto max-w-6xl space-y-14 px-4 pt-12 sm:px-6">
        <section aria-labelledby="held">
          <div className="flex flex-wrap items-end justify-between gap-4 pb-3">
            <div>
              <h3 id="held" className="font-serif text-2xl">{isToday ? "What you have" : `What you had in ${point ? monthOf(point.on) : ""}`}</h3>
              <p className="mt-1 min-h-5 text-sm text-muted-foreground">
                {workedOut > 0 && `${workedOut}% of this was worked out from what things cost and loan terms`}
              </p>
            </div>
            <Segmented label="Group by" value={angle} onChange={setAngle}
              options={[{ value: "asset", label: "By thing" }, { value: "account", label: "By account" }]} />
          </div>
          <HoldingsList rows={rows} facts={facts} angle={angle} onOpenPast={openPast} />
          {rows.some(({ market }) => market?.startsWith("coinmarketcap")) && (
            // Their terms ask for the credit and the link.
            <p className="pt-4 text-xs text-muted-foreground">
              Prices from <a href="https://coinmarketcap.com" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">CoinMarketCap</a>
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
      {dialog}
    </div>
  );
}
