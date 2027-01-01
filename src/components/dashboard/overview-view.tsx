"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, ChevronDown, Download, FileUp, Link2, Landmark, Trash2 } from "lucide-react";
import { BranchList } from "@/components/dashboard/branch-list";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { EntryList, RecentList } from "@/components/dashboard/entry-list";
import { OverviewHero } from "@/components/dashboard/overview-hero";
import { QuickEntry } from "@/components/dashboard/quick-entry";
import { RangePicker } from "@/components/dashboard/range-picker";
import { Reveal } from "@/components/dashboard/reveal";
import { Segmented } from "@/components/dashboard/segmented";
import { TargetSelect } from "@/components/dashboard/target-select";
import { useSort } from "@/components/dashboard/transaction-row";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRangeStatus, type RangeStatus } from "@/lib/account-read";
import { localToday } from "@/lib/bank-csv";
import { useBanksSync } from "@/lib/banks-sync";
import { useBudget } from "@/lib/budget-context";
import { describeRange, type DateRange } from "@/lib/date-range";
import { formatIsoDate } from "@/lib/days";
import { growBranches, listEntries, type Entry } from "@/lib/overview";
import {
  addRows,
  EMPTY_SPENDING,
  removeTransactions,
  summarizeMonth,
  summarizeSpan,
  type DaySpan,
  type MonthSummary,
} from "@/lib/spending";
import { useSyncStatus } from "@/lib/sync-status";
import { openOverview, setListShape, useListShape, useRange, type ListShape } from "@/lib/url-state";
import { getWorthNow, useWorthHistory } from "@/lib/worth-history";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;

const monthName = (month: string) => formatIsoDate(month, { month: "long" });

const sumUnsorted = (unsorted: MonthSummary["unsorted"]) => unsorted.reduce((sum, { total }) => sum + total, 0);

/** On the plan, once there's something to say. Until then transactions stay out of the way. */
export function SpendingSoFar() {
  const { state, spending } = useBudget();
  const month = localToday().slice(0, 7);
  const { planned, spent, unsorted } = useMemo(() => summarizeMonth(state, spending, month), [state, spending, month]);
  const uncategorized = sumUnsorted(unsorted);
  if (!spending.transactions.some(({ date }) => date.startsWith(month))) return null;

  return (
    <button
      type="button"
      onClick={() => openOverview(month)}
      className="group -mx-2.5 mt-4 flex min-h-11 w-[calc(100%+1.25rem)] items-center gap-3 rounded-lg px-2.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="min-w-0 flex-1 text-muted-foreground">
        Actually spent in {monthName(month)}:{" "}
        <span className="font-medium tabular-nums text-foreground">{formatWholeMoney(spent)}</span> of{" "}
        <span className="tabular-nums">{formatWholeMoney(planned)}</span>
        {uncategorized >= 1 && <span className="tabular-nums">, {formatWholeMoney(uncategorized)} uncategorized</span>}
      </span>
      <ArrowRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
      />
    </button>
  );
}

/** What happened with your money, for any stretch of time. */
export function OverviewView() {
  const range = useRange();
  const status = useRangeStatus(range);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Overview</h2>
        <RangePicker className="-mr-1" />
      </div>
      {status.is === "here" ? <RangeDetails range={range} /> : <RangePlaceholder range={range} status={status} />}
    </>
  );
}

/** How to talk about a range in a sentence: "in December", "in the last 3 months". */
function sayWhen(range: DateRange): string {
  if (range.kind === "all") return "altogether";
  if (range.kind === "recent") return `in the ${describeRange(range).toLowerCase()}`;
  if (range.kind === "custom") return `from ${describeRange(range)}`;
  return `in ${sayName(range)}`;
}

/** "December" for this year's, or the whole of it. */
function sayName(range: DateRange): string {
  if (range.kind !== "month" || range.code.slice(0, 4) !== localToday().slice(0, 4)) return describeRange(range);
  return monthName(range.code);
}

/** "All time" and a year not over yet reach into the future: stop at what there is. */
function useSpan(range: DateRange): DaySpan {
  const { spending } = useBudget();
  return useMemo(() => {
    if (range.kind !== "all") return { since: range.since, until: range.until };
    const today = localToday();
    let [since, until] = [today, today];
    for (const { date } of spending.transactions) {
      if (date < since) since = date;
      if (date > until) until = date;
    }
    return { since, until };
  }, [range, spending.transactions]);
}

function RangePlaceholder({ range, status }: { range: DateRange; status: RangeStatus }) {
  const name = describeRange(range);
  if (status.is === "failed") return (
    <div role="alert" className="mt-8 flex items-center justify-between gap-3 rounded-xl border border-border p-4 text-sm">
      Couldn’t load purchases for {name}.
      {status.retry && <Button variant="outline" size="sm" onClick={status.retry}>Try again</Button>}
    </div>
  );
  return (
    <div role="status" className="mt-6">
      <span className="sr-only">Loading purchases for {name}</span>
      <div aria-hidden="true" className="motion-safe:animate-pulse">
        <div className="h-5 w-40 rounded bg-muted" />
        <div className="mt-3 h-[clamp(3.5rem,15vw,6.5rem)] w-1/2 max-w-64 rounded-xl bg-muted" />
        <div className="mt-3 h-5 w-56 max-w-full rounded bg-muted" />
        <div className="mt-6 aspect-[5/1] rounded-xl bg-muted/60" />
        <div className="mt-8 divide-y divide-border border-y border-border">
          {["w-32", "w-48", "w-24", "w-40"].map(width => (
            <div key={width} className="flex min-h-14 items-center justify-between gap-4">
              <div className={cn("h-4 rounded bg-muted", width)} />
              <div className="h-4 w-16 rounded bg-muted" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Everything about a stretch of days: the figures, then what they're made of. */
function RangeDetails({ range }: { range: DateRange }) {
  const syncStatus = useSyncStatus();
  const reduceMotion = useReducedMotion();
  const { state, spending, updateSpending } = useBudget();
  const { openBank, openBanks, openLunchMoney } = useDetailDialogs();
  const canConnect = useBanksSync().state?.isAvailable ?? false;
  const shape = useListShape();
  const span = useSpan(range);
  const name = sayName(range);
  const summary = useMemo(() => summarizeSpan(state, spending, span), [state, spending, span]);
  const entries = useMemo(() => listEntries(state, spending, summary), [state, spending, summary]);
  const now = useMemo(() => getWorthNow(state), [state]);
  const history = useWorthHistory(span, now);
  const inSpan = useMemo(
    () => spending.transactions.filter(({ date }) => date >= span.since && date <= span.until),
    [spending, span],
  );

  return (
    <motion.div initial={{ opacity: reduceMotion ? 1 : 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }}>
      <OverviewHero
        key={range.code}
        span={span}
        when={sayWhen(range)}
        summary={summary}
        hasPurchases={inSpan.length > 0}
        now={now}
        history={history}
      />

      <AddPurchase span={span} onConnectBank={canConnect ? () => openBanks() : undefined} onImportBank={openBank} onImportLunchMoney={openLunchMoney} />

      {inSpan.length === 0 ? (
        <p className="hatched mt-8 rounded-2xl border border-border px-6 py-14 text-center text-sm text-muted-foreground">
          <span className="rounded bg-background px-2 py-1 box-decoration-clone">
            {range.kind === "all" ? "Nothing here yet." : `Nothing for ${name} yet.`} Import from your bank or Lunch Money, or type a purchase above.
          </span>
        </p>
      ) : (
        <Purchases summary={summary} entries={entries} shape={shape} />
      )}

      <div className="mt-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs text-muted-foreground">
        <p className="max-w-prose">
          Purchases are saved {syncStatus === "saved" || syncStatus === "saving" ? "in your account" : "in this browser"} and in backups you download. They’re never part of a
          share link.
        </p>
        <div className="-mx-3 flex flex-wrap">
          {inSpan.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground pointer-coarse:h-11"
              onClick={() =>
                updateSpending(removeTransactions(spending, new Set(inSpan.map(({ id }) => id))), `Cleared ${name}`, { announce: true })
              }
            >
              <Trash2 /> Clear {name}
            </Button>
          )}
          {spending.transactions.length > inSpan.length && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground pointer-coarse:h-11"
              onClick={() => updateSpending(EMPTY_SPENDING, "Cleared everything", { announce: true })}
            >
              <Trash2 /> Clear everything
            </Button>
          )}
        </div>
      </div>
    </motion.div>
  );
}

const SHAPES: { value: ListShape; label: string }[] = [
  { value: "recent", label: "Recent" },
  { value: "category", label: "By category" },
];

/** The same purchases either way: as they happened, or by where they went. */
function Purchases({ summary, entries, shape }: { summary: MonthSummary; entries: Entry[]; shape: ListShape }) {
  const { state, spending } = useBudget();
  const branches = useMemo(
    () => (shape === "category" ? growBranches(state, spending, summary, entries) : []),
    [shape, state, spending, summary, entries],
  );
  const transfers = entries.filter(({ kind }) => kind === "transfer");
  const notCounted = entries.filter(({ kind }) => kind === "in" || kind === "left-out");

  return (
    <section aria-label="Transactions" className="mt-10">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-base font-semibold">Transactions</h2>
        <Segmented label="Show transactions" size="sm" value={shape} options={SHAPES} onChange={setListShape} />
      </div>
      <ToSort unsorted={summary.unsorted} />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={shape}
          initial={{ opacity: 0, x: shape === "category" ? 16 : -16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
          transition={{ duration: 0.24, ease: EASE }}
        >
          {shape === "recent" ? (
            <RecentList entries={entries} />
          ) : (
            <div className="mt-4">
              <BranchList branches={branches} />
              <div className="mt-6">
                {transfers.length > 0 && <Transfers entries={transfers} />}
                {notCounted.length > 0 && (
                  <Aside label="Not counted" count={notCounted.length} about="Money coming in, and what you left out. Open one to count it.">
                    <EntryList entries={notCounted} />
                  </Aside>
                )}
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}

/** One line until it's opened, so a long import doesn't push the purchases away. */
function ToSort({ unsorted }: { unsorted: MonthSummary["unsorted"] }) {
  const [isOpen, setIsOpen] = useState(false);
  const sort = useSort();
  return (
    <AnimatePresence initial={false}>
      {unsorted.length > 0 && (
        <Reveal key="unsorted">
          <section aria-label="To sort" className="pt-4">
            <div className="rounded-xl border border-dashed border-border">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setIsOpen(!isOpen)}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-4 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{unsorted.length} to sort</span>
                  <span className="text-muted-foreground max-sm:hidden"> · pick once, the rest follow</span>
                </span>
                <span className="tabular-nums">{formatWholeMoney(sumUnsorted(unsorted))}</span>
                <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200", isOpen && "rotate-180")} />
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <Reveal>
                    <ul className="divide-y divide-border border-t border-border px-4">
                      <AnimatePresence initial={false}>
                        {unsorted.map((entry) => (
                          <li key={entry.key}>
                            <Reveal>
                              <div className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 py-2.5 text-sm">
                                <div className="min-w-0 flex-1 basis-40">
                                  <p className="truncate">{entry.label}</p>
                                  <p className="text-xs text-muted-foreground">
                                    {entry.transactions.length > 1
                                      ? `${entry.transactions.length} purchases`
                                      : formatIsoDate(entry.transactions[0].date, { month: "short", day: "numeric" })}
                                  </p>
                                </div>
                                <span className="font-medium tabular-nums">{formatMoney(entry.total)}</span>
                                <TargetSelect
                                  label={`Where ${entry.label} belongs`}
                                  value=""
                                  onChange={(target) => sort(entry.transactions[0], target, entry.scope)}
                                  className="w-full sm:w-52"
                                />
                              </div>
                            </Reveal>
                          </li>
                        ))}
                      </AnimatePresence>
                    </ul>
                  </Reveal>
                )}
              </AnimatePresence>
            </div>
          </section>
        </Reveal>
      )}
    </AnimatePresence>
  );
}

interface AddPurchaseProps {
  span: DaySpan;
  /** Left out where banks can’t be connected. */
  onConnectBank?: () => void;
  onImportBank: () => void;
  onImportLunchMoney: () => void;
}

function AddPurchase({ span, onConnectBank, onImportBank, onImportLunchMoney }: AddPurchaseProps) {
  const { state, spending, updateSpending } = useBudget();
  const today = localToday();
  const isWithin = (day: string) => day >= span.since && day <= span.until;
  const defaultDate = isWithin(today) ? today : span.since;
  const [picked, setPicked] = useState<string | null>(null);
  // A date picked for another span doesn't carry over.
  const date = picked && isWithin(picked) ? picked : defaultDate;

  return (
    <div className="mt-8 flex flex-col gap-2 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 items-start rounded-xl border border-border bg-card p-1">
        <QuickEntry
          label="Add a purchase"
          name="purchase"
          placeholder="Lunch 18"
          unit=""
          className="min-w-0 flex-1"
          onAdd={(label, amount) =>
            updateSpending(
              addRows(spending, state, [{ date, label, amount }], { allowRepeats: true }).log,
              `Added ${label} ${formatMoney(amount)}`,
            )
          }
        />
        <input
          type="date"
          aria-label="Date of the purchase"
          value={date}
          min={span.since}
          max={span.until}
          onChange={(event) => setPicked(event.target.value || null)}
          className="h-10 w-34 shrink-0 rounded-lg bg-transparent px-2 text-base text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm pointer-coarse:h-12"
        />
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="h-12 rounded-xl bg-card px-4 pointer-coarse:h-14">
            <Download /> Import <ChevronDown className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {onConnectBank && (
            <DropdownMenuItem className="pointer-coarse:h-11" onSelect={onConnectBank}>
              <Link2 className="size-4" /> Connect a bank
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className="pointer-coarse:h-11" onSelect={onImportBank}>
            <FileUp className="size-4" /> Bank CSV file
          </DropdownMenuItem>
          <DropdownMenuItem className="pointer-coarse:h-11" onSelect={onImportLunchMoney}>
            <Landmark className="size-4" /> Lunch Money
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** A quiet list at the end of the page that opens when asked. */
function Aside({ label, count, total, about, children }: {
  label: string;
  count: number;
  total?: number;
  about: string;
  children: React.ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <section aria-label={label}>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="flex min-h-11 items-center gap-2 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {label} <span className="tabular-nums">{count}</span>
        {total !== undefined && <span className="tabular-nums">· {formatWholeMoney(total)}</span>}
        <ChevronDown aria-hidden="true" className={cn("size-4 transition-transform", isOpen && "rotate-180")} />
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <Reveal>
            <div className="pb-4">
              <p className="text-xs text-muted-foreground">{about}</p>
              {children}
            </div>
          </Reveal>
        )}
      </AnimatePresence>
    </section>
  );
}

/** Moves between the person's own accounts, one line each, by kind when there are several. */
function Transfers({ entries }: { entries: Entry[] }) {
  const sum = (list: Entry[]) => list.reduce((total, { amount }) => total + Math.abs(amount), 0);
  const kinds = [...Map.groupBy(entries, ({ group }) => group ?? "Other transfers")].sort(([, a], [, b]) => sum(b) - sum(a));
  return (
    <Aside
      label="Transfers"
      count={entries.length}
      total={sum(entries)}
      about="Money moving between your own accounts, such as card payments. Not counted as spending. Payments to a debt in your plan are up there with it."
    >
      {kinds.map(([kind, list]) => (
        <div key={kind}>
          {kinds.length > 1 && (
            <p className="mt-4 flex justify-between gap-4 text-sm font-medium">
              <span className="min-w-0 truncate">{kind}</span>
              <span className="tabular-nums">{formatWholeMoney(sum(list))}</span>
            </p>
          )}
          <EntryList entries={list} />
        </div>
      ))}
    </Aside>
  );
}
