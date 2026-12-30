"use client";

import { useId, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, Download, FileUp, Landmark, Trash2, ZoomIn } from "lucide-react";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { FIELD_CLASS } from "@/components/dashboard/form-fields";
import { Reveal } from "@/components/dashboard/reveal";
import { Money } from "@/components/dashboard/money";
import { QuickEntry } from "@/components/dashboard/quick-entry";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { localToday } from "@/lib/bank-csv";
import { useBudget } from "@/lib/budget-context";
import {
  getCategoriesInTreeOrder,
  getCategoryById,
  getCategoryPathLabel,
  getItemsForCategory,
  getUnassignedItems,
  isBalanceOnly,
} from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getGradientEnd, getUnassignedColor, resolveCategoryColor } from "@/lib/design-language";
import {
  addRows,
  CATEGORY_SEPARATOR,
  createResolver,
  EMPTY_SPENDING,
  isTransferTarget,
  merchantKey,
  NOT_SPENDING,
  removeTransactions,
  sortTransaction,
  summarizeMonth,
  TRANSFER,
  transferWith,
  type MonthSummary,
  type SpendingGroup,
  type SpendingLine,
  type SortScope,
  type Transaction,
} from "@/lib/spending";
import { findOtherSides, getMoves, getOwnAccounts, linkTransactions, unlinkTransaction, type Move } from "@/lib/transfers";
import { useMonths } from "@/lib/account-read";
import { useOwner } from "@/lib/account";
import { useSyncStatus } from "@/lib/sync-status";
import { openTransactions, setDashboardView, useTransactionsMonth } from "@/lib/url-state";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;

function formatIsoDate(date: string, options: Intl.DateTimeFormatOptions): string {
  const [year, month, day = 1] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", options).format(new Date(year, month - 1, day));
}

const monthName = (month: string) => formatIsoDate(month, { month: "long" });

function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split("-").map(Number);
  return localToday(new Date(year, number - 1 + by, 1)).slice(0, 7);
}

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
      onClick={() => openTransactions(month)}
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

/** What was actually spent, a month at a time, next to what was planned. */
export function TransactionsView() {
  const syncStatus = useSyncStatus();
  const month = useTransactionsMonth();
  const { loaded, error } = useMonths();
  const owner = useOwner();
  const thisMonth = localToday().slice(0, 7);
  const waiting = owner && syncStatus !== "signed-out" && !loaded.has(month) && !loaded.has("all");

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Transactions</h2>
        <div className="flex items-center">
          <Button
            variant="ghost"
            size="icon"
            className="pointer-coarse:size-11"
            aria-label="Previous month"
            onClick={() => openTransactions(shiftMonth(month, -1))}
          >
            <ChevronLeft />
          </Button>
          <p aria-live="polite" className="min-w-32 text-center text-sm font-medium max-[374px]:min-w-0 max-[374px]:text-xs">
            {formatIsoDate(month, { month: "long", year: "numeric" })}
          </p>
          <Button
            variant="ghost"
            size="icon"
            className="-mr-2 pointer-coarse:size-11"
            aria-label="Next month"
            disabled={month >= thisMonth}
            onClick={() => openTransactions(shiftMonth(month, 1))}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>

      {waiting ? (
        <MonthPlaceholder month={month} offline={syncStatus === "offline"} retry={error?.month === month ? error.retry : undefined} />
      ) : (
        <MonthDetails month={month} />
      )}
    </>
  );
}

function MonthPlaceholder({ month, retry, offline }: { month: string; retry?: () => void; offline: boolean }) {
  const name = formatIsoDate(month, { month: "long", year: "numeric" });
  if (retry || offline) return (
    <div role="alert" className="mt-8 flex items-center justify-between gap-3 rounded-xl border border-border p-4 text-sm">
      Couldn’t load purchases for {name}.
      {retry && <Button variant="outline" size="sm" onClick={retry}>Try again</Button>}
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

function MonthDetails({ month }: { month: string }) {
  const syncStatus = useSyncStatus();
  const reduceMotion = useReducedMotion();
  const { state, spending, updateSpending } = useBudget();
  const { openBank, openLunchMoney } = useDetailDialogs();
  const { designLanguage } = useDesignLanguage();
  const summary = useMemo(() => summarizeMonth(state, spending, month), [state, spending, month]);
  const { planned, spent, groups, unsorted, transfers, notSpending, byDay } = summary;

  const moves = useMemo(() => getMoves(state, spending, transfers), [state, spending, transfers]);

  const today = localToday();
  const thisMonth = today.slice(0, 7);
  const inMonth = spending.transactions.filter(({ date }) => date.startsWith(month));
  const left = planned - spent;
  const isOver = planned > 0 && left < 0;

  const sort = (transaction: Transaction, target: string, scope: SortScope) =>
    updateSpending(
      sortTransaction(spending, state, transaction.id, target, scope),
      target === NOT_SPENDING
        ? `Left out ${transaction.label}`
        : isTransferTarget(target)
          ? `Marked ${transaction.label} as a transfer`
          : `Sorted ${transaction.label}`,
      { announce: true },
    );

  const colorOf = (group: SpendingGroup) => {
    const category = group.categoryId ? getCategoryById(state, group.categoryId) : undefined;
    return category
      ? resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage)
      : getUnassignedColor(designLanguage);
  };

  return (
    <motion.div initial={{ opacity: reduceMotion ? 1 : 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.16 }}>
      <div className="mt-6">
        <p className="text-sm text-muted-foreground">
          {month === thisMonth ? `Spent in ${monthName(month)} so far` : `Spent in ${monthName(month)}`}
        </p>
        <Money
          whole
          value={spent}
          className="display-number mt-3 block text-[clamp(3.5rem,15vw,6.5rem)] font-semibold"
        />
        <p className="mt-3 text-sm tabular-nums text-muted-foreground">
          {planned > 0 ? (
            <>
              <span className={cn("font-medium", isOver ? "text-foreground" : "text-positive")}>
                {formatWholeMoney(Math.abs(left))} {isOver ? "more than" : "left of"}
              </span>{" "}
              the {formatWholeMoney(planned)} you planned
            </>
          ) : (
            "Nothing planned to compare it with yet."
          )}
        </p>
      </div>

      {inMonth.length > 0 && (
        <SpentChart
          byDay={byDay}
          planned={planned}
          lastDay={month === thisMonth ? Number(today.slice(8)) : byDay.length - 1}
          month={month}
        />
      )}

      <AddPurchase month={month} onImportBank={openBank} onImportLunchMoney={openLunchMoney} />

      {inMonth.length === 0 && (
        <p className="hatched mt-8 rounded-2xl border border-border px-6 py-14 text-center text-sm text-muted-foreground">
          <span className="rounded bg-background px-2 py-1 box-decoration-clone">
            Nothing for {monthName(month)} yet. Import from your bank or Lunch Money, or type a
            purchase above.
          </span>
        </p>
      )}

      <AnimatePresence initial={false}>
        {unsorted.length > 0 && (
          <Reveal key="unsorted">
            <section id="to-sort" aria-label="To sort" className="scroll-mt-20 pt-10">
              <h2 className="text-base font-semibold">
                To sort{" "}
                <span className="font-normal tabular-nums text-muted-foreground">{unsorted.length}</span>
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {unsorted.some(({ scope }) => scope === "category")
                  ? "Pick once per category or shop. The rest follow, and so do later imports."
                  : "Pick once per shop. The rest follow, and so do later imports."}
              </p>
              <ul className="mt-3 divide-y divide-border border-y border-border">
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
            </section>
          </Reveal>
        )}
      </AnimatePresence>

      {inMonth.length > 0 && (groups.length > 0 || unsorted.length > 0) && (
        <section aria-label="Planned and actual" className="mt-10">
          <h2 className="text-base font-semibold">Against your plan</h2>
          <ul className="mt-3 divide-y divide-border border-y border-border">
            {groups.map((group) => (
              <GroupRow key={group.id} group={group} color={colorOf(group)} onSort={sort} />
            ))}
            {unsorted.length > 0 && (
              <li>
                <button
                  type="button"
                  onClick={() => document.getElementById("to-sort")?.scrollIntoView({ behavior: "smooth" })}
                  className="flex min-h-14 w-full items-center justify-between gap-4 rounded-md py-2.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span>
                    <span className="block font-medium">Uncategorized</span>
                    <span className="block text-xs text-muted-foreground">Not in your plan. Sort them above</span>
                  </span>
                  <span className="font-medium tabular-nums">{formatWholeMoney(sumUnsorted(unsorted))}</span>
                </button>
              </li>
            )}
          </ul>
        </section>
      )}

      <div className="mt-6">
        {moves.length > 0 && <Transfers moves={moves} onSort={sort} />}
        {notSpending.length > 0 && (
          <Aside label="Not counted" count={notSpending.length} about="Money coming in, and what you left out. Open one to count it.">
            <TransactionList transactions={notSpending} onSort={sort} />
          </Aside>
        )}
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs text-muted-foreground">
        <p className="max-w-prose">
          Purchases are saved {syncStatus === "saved" || syncStatus === "saving" ? "in your account" : "in this browser"} and in backups you download. They’re never part of a
          share link.
        </p>
        <div className="-mx-3 flex flex-wrap">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground pointer-coarse:h-11"
            onClick={() => setDashboardView("explore")}
          >
            <ZoomIn /> Explore spending
          </Button>
          {inMonth.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground pointer-coarse:h-11"
              onClick={() =>
                updateSpending(
                  removeTransactions(spending, new Set(inMonth.map(({ id }) => id))),
                  `Cleared ${monthName(month)}`,
                  { announce: true },
                )
              }
            >
              <Trash2 /> Clear {monthName(month)}
            </Button>
          )}
          {spending.transactions.length > inMonth.length && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground pointer-coarse:h-11"
              onClick={() => updateSpending(EMPTY_SPENDING, "Cleared every month", { announce: true })}
            >
              <Trash2 /> Clear every month
            </Button>
          )}
        </div>
      </div>
    </motion.div>
  );
}

const CHART_WIDTH = 1000;
const CHART_HEIGHT = 200;

/** Spending climbing through the month towards what was planned. */
function SpentChart({
  byDay,
  planned,
  lastDay,
  month,
}: {
  byDay: number[];
  planned: number;
  lastDay: number;
  month: string;
}) {
  const gradientId = useId();
  const reduceMotion = useReducedMotion();
  const days = byDay.length - 1;
  const top = Math.max(planned, ...byDay, 1) * 1.08;
  const low = Math.min(0, ...byDay);
  const toX = (day: number) => (day / days) * CHART_WIDTH;
  const toY = (value: number) => CHART_HEIGHT - ((value - low) / (top - low)) * CHART_HEIGHT;

  // A purchase dated ahead of today still counts, so show it.
  const end = Math.max(lastDay, byDay.findLastIndex((value, day) => day > 0 && value !== byDay[day - 1]));
  let line = `M0,${toY(byDay[0])}`;
  for (let day = 1; day <= end; day += 1) line += `H${toX(day)}V${toY(byDay[day])}`;
  const color = planned > 0 && byDay[end] > planned ? "var(--foreground)" : "var(--positive)";

  return (
    <div className="mt-8">
      <div
        role="img"
        aria-label={`${formatWholeMoney(byDay[end])} spent by ${formatIsoDate(`${month}-${end}`, { month: "long", day: "numeric" })}${planned > 0 ? `, with ${formatWholeMoney(planned)} planned for the month` : ""}`}
        className="relative h-40 sm:h-56"
      >
        <motion.svg
          key={month}
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          preserveAspectRatio="none"
          className="size-full overflow-visible"
          initial={reduceMotion ? false : { clipPath: "inset(-10px 100% -10px 0px)" }}
          animate={{ clipPath: "inset(-10px -10px -10px 0px)" }}
          transition={{ duration: 0.7, ease: EASE }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <path d={`${line}V${CHART_HEIGHT}H0Z`} fill={`url(#${gradientId})`} />
          <line x1={0} x2={CHART_WIDTH} y1={CHART_HEIGHT} y2={CHART_HEIGHT} stroke="var(--border)" vectorEffect="non-scaling-stroke" />
          {planned > 0 && (
            <line
              x1={0}
              x2={CHART_WIDTH}
              y1={toY(planned)}
              y2={toY(planned)}
              stroke="var(--muted-foreground)"
              strokeWidth={1.5}
              strokeDasharray="2 5"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <path d={line} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </motion.svg>
        {planned > 0 && (
          <span
            aria-hidden="true"
            className="absolute left-0 mt-1.5 text-xs text-muted-foreground"
            style={{ top: `${(toY(planned) / CHART_HEIGHT) * 100}%` }}
          >
            Planned
          </span>
        )}
      </div>
      <div aria-hidden="true" className="mt-2 flex justify-between text-xs text-muted-foreground">
        <span>{formatIsoDate(`${month}-1`, { month: "short", day: "numeric" })}</span>
        <span>{formatIsoDate(`${month}-${days}`, { month: "short", day: "numeric" })}</span>
      </div>
    </div>
  );
}

interface AddPurchaseProps {
  month: string;
  onImportBank: () => void;
  onImportLunchMoney: () => void;
}

function AddPurchase({ month, onImportBank, onImportLunchMoney }: AddPurchaseProps) {
  const { state, spending, updateSpending } = useBudget();
  const today = localToday();
  const defaultDate = today.startsWith(month) ? today : `${month}-01`;
  const [picked, setPicked] = useState<string | null>(null);
  // A date picked for another month doesn't carry over.
  const date = picked?.startsWith(month) ? picked : defaultDate;
  const lastDay = shiftMonth(month, 1);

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
          min={`${month}-01`}
          max={endOf(lastDay)}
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

/** The day before a month starts. */
function endOf(nextMonth: string): string {
  const [year, number] = nextMonth.split("-").map(Number);
  return localToday(new Date(year, number - 1, 0));
}

type SortHandler = (transaction: Transaction, target: string, scope: SortScope) => void;

function GroupRow({ group, color, onSort }: { group: SpendingGroup; color: string; onSort: SortHandler }) {
  const [isOpen, setIsOpen] = useState(false);
  const share = group.planned > 0 ? Math.min(1, Math.max(0, group.actual / group.planned)) : group.actual > 0 ? 1 : 0;

  return (
    <li>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="block w-full rounded-lg py-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex items-center gap-2.5 text-sm">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
          <span className="min-w-0 flex-1 truncate font-medium">{group.label}</span>
          <PlannedActual line={group} />
          <ChevronDown
            aria-hidden="true"
            className={cn("size-4 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-180")}
          />
        </span>
        <span aria-hidden="true" className="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-[var(--track)]">
          <motion.span
            className="block h-full origin-left rounded-full"
            style={{ background: `linear-gradient(90deg, ${color}, ${getGradientEnd(color)})` }}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: share }}
            transition={{ type: "spring", stiffness: 200, damping: 32 }}
          />
        </span>
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <Reveal>
            <div className="pb-4 sm:pl-5">
              {group.lines.map((line) => (
                <div key={line.id} className="flex min-h-9 items-center justify-between gap-4 text-sm">
                  <span className="min-w-0 truncate">{line.label}</span>
                  <PlannedActual line={line} />
                </div>
              ))}
              {group.transactions.length > 0 ? (
                <TransactionList transactions={group.transactions} onSort={onSort} />
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">No purchases here this month.</p>
              )}
            </div>
          </Reveal>
        )}
      </AnimatePresence>
    </li>
  );
}

function PlannedActual({ line }: { line: SpendingLine }) {
  return (
    <span className="shrink-0 tabular-nums text-muted-foreground">
      <span className="font-medium text-foreground">{formatWholeMoney(line.actual)}</span>
      {line.planned > 0 && ` of ${formatWholeMoney(line.planned)}`}
    </span>
  );
}

const SHOWN_AT_FIRST = 8;

interface Line {
  transaction: Transaction;
  title: string;
  amount: number;
}

function TransactionList({ transactions, onSort }: { transactions: Transaction[]; onSort: SortHandler }) {
  return (
    <LineList
      lines={transactions.map((transaction) => ({ transaction, title: transaction.label, amount: transaction.amount }))}
      onSort={onSort}
    />
  );
}

function LineList({ lines, onSort }: { lines: Line[]; onSort: SortHandler }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? lines : lines.slice(0, SHOWN_AT_FIRST);

  return (
    <ul className="mt-2 border-t border-dashed border-border pt-2">
      {shown.map(({ transaction, title, amount }) => (
        <li key={transaction.id} data-transaction={transaction.id}>
          <button
            type="button"
            aria-expanded={openId === transaction.id}
            onClick={() => setOpenId(openId === transaction.id ? null : transaction.id)}
            className="-mx-2 flex min-h-9 w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          >
            <span className="w-12 shrink-0 text-xs tabular-nums text-muted-foreground">
              {formatIsoDate(transaction.date, { month: "short", day: "numeric" })}
            </span>
            <span className="min-w-0 flex-1 truncate">{title}</span>
            <span className="shrink-0 tabular-nums">{formatMoney(amount)}</span>
          </button>
          <AnimatePresence initial={false}>
            {openId === transaction.id && (
              <Reveal>
                <TransactionEditor transaction={transaction} onSort={onSort} />
              </Reveal>
            )}
          </AnimatePresence>
        </li>
      ))}
      {lines.length > shown.length && (
        <li>
          <Button variant="ghost" size="sm" className="-ml-3 text-muted-foreground pointer-coarse:h-11" onClick={() => setShowsAll(true)}>
            Show all {lines.length}
          </Button>
        </li>
      )}
    </ul>
  );
}

const LINK_PREFIX = "link:";

function TransactionEditor({ transaction: shown, onSort }: { transaction: Transaction; onSort: SortHandler }) {
  const { state, spending, updateSpending } = useBudget();
  // A debt payment can be listed with only the part of it that counts.
  const transaction = useMemo(() => spending.transactions.find(({ id }) => id === shown.id) ?? shown, [spending, shown]);
  const [scope, setScope] = useState<SortScope>("merchant");
  const { label, category, link, target } = transaction;
  const place = createResolver(state, spending)(target);
  const isTransfer = isTransferTarget(target);
  const partner = link ? spending.transactions.find((other) => other.link === link && other.id !== transaction.id) : undefined;
  const otherSides = useMemo(() => findOtherSides(spending, transaction), [spending, transaction]);
  const value = partner
    ? `${LINK_PREFIX}${partner.id}`
    : isTransfer || place === NOT_SPENDING
      ? // An account that's gone since leaves a plain transfer.
        getOwnAccounts(state).some(({ id }) => transferWith(id) === target) || !isTransfer ? target! : TRANSFER
      : (place?.itemId ?? place?.categoryId ?? "");

  const describeSide = ({ id, date, label, account }: Transaction) => ({
    value: `${LINK_PREFIX}${id}`,
    label: [formatIsoDate(date, { month: "short", day: "numeric" }), label, account && spending.accounts?.[account]].filter(Boolean).join(" · "),
  });

  const choose = (next: string) => {
    if (next.startsWith(LINK_PREFIX)) {
      updateSpending(
        linkTransactions(spending, [transaction.id, next.slice(LINK_PREFIX.length)]),
        `Linked both sides of ${label}`,
        { announce: true },
      );
    } else if (partner && next === TRANSFER) {
      updateSpending(unlinkTransaction(spending, transaction.id), `Unlinked ${label}`, { announce: true });
    } else {
      onSort(transaction, next, scope);
    }
  };

  return (
    <div className="my-1 rounded-xl border border-border bg-muted/50 p-3">
      {partner && <p className="mb-2 text-xs text-muted-foreground">Linked with its other side</p>}
      <div className="flex gap-2">
        <TargetSelect
          label={`Where ${label} belongs`}
          value={value}
          onChange={choose}
          otherSides={[...(partner ? [partner] : []), ...otherSides].map(describeSide)}
          transferLabel={transaction.amount < 0 ? "Transfer from" : "Transfer to"}
          ownAccount={transaction.account}
          className="flex-1"
        />
        <Button
          variant="ghost"
          size="icon"
          className="size-10 text-muted-foreground hover:text-negative pointer-coarse:size-11"
          aria-label={`Remove ${label}`}
          onClick={() =>
            updateSpending(
              removeTransactions(spending, new Set([transaction.id])),
              `Removed ${label}`,
              { announce: true },
            )
          }
        >
          <Trash2 />
        </Button>
      </div>
      <label className="mt-2 flex min-h-9 items-center gap-2 text-xs text-muted-foreground pointer-coarse:min-h-11">
        <span className="shrink-0">Applies to</span>
        <select
          aria-label="What this applies to"
          value={scope}
          onChange={(event) => setScope(event.target.value as SortScope)}
          className="h-9 min-w-0 flex-1 cursor-pointer truncate rounded-md bg-transparent text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-xs pointer-coarse:h-11"
        >
          <option value="merchant">Everything from “{merchantKey(label)}”</option>
          {category && <option value="category">Everything in {category.split(CATEGORY_SEPARATOR).at(-1)}</option>}
          <option value="one">Only this one</option>
        </select>
      </label>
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

const titleOf = ({ from, to, transaction }: Move) =>
  from && to ? `${from} → ${to}` : to ? `${transaction.label} → ${to}` : from && transaction.amount < 0 ? `${from} → ${transaction.label}` : transaction.label;

/** Moves between the person's own accounts, one line each, by kind when there are several. */
function Transfers({ moves, onSort }: { moves: Move[]; onSort: SortHandler }) {
  const sum = (list: Move[]) => list.reduce((total, { amount }) => total + amount, 0);
  const kinds = [...Map.groupBy(moves, ({ kind }) => kind ?? "Other transfers")].sort(([, a], [, b]) => sum(b) - sum(a));
  return (
    <Aside
      label="Transfers"
      count={moves.length}
      total={sum(moves)}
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
          <LineList
            lines={list.map((move) => ({ transaction: move.transaction, title: titleOf(move), amount: move.amount }))}
            onSort={onSort}
          />
        </div>
      ))}
    </Aside>
  );
}

/** Every place a purchase can go. The phone's own picker keeps long plans easy to scroll. */
function TargetSelect({
  label,
  value,
  onChange,
  otherSides = [],
  transferLabel = "Transfer to",
  ownAccount,
  className,
}: {
  label: string;
  value: string;
  onChange: (target: string) => void;
  /** Lines that could be the same money arriving, or leaving. */
  otherSides?: { value: string; label: string }[];
  transferLabel?: string;
  /** The account it's in, which it can't also be a transfer to. */
  ownAccount?: string;
  className?: string;
}) {
  const { state } = useBudget();
  const accounts = getOwnAccounts(state).filter(({ id }) => id !== ownAccount);
  const unassigned = getUnassignedItems(state);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={cn(FIELD_CLASS, "truncate", className)}
    >
      <option value="" disabled>
        Sort into…
      </option>
      {getCategoriesInTreeOrder(state).map(({ category }) => {
        const items = getItemsForCategory(state, category.id).filter(
          (item) => !item.fromPay && !isBalanceOnly(item),
        );
        return (
          <optgroup key={category.id} label={getCategoryPathLabel(state, category.id)}>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
            <option value={category.id}>
              {items.length > 0 ? `Other ${category.name.toLowerCase()}` : category.name}
            </option>
          </optgroup>
        );
      })}
      {unassigned.length > 0 && (
        <optgroup label="Unassigned">
          {unassigned.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label="Doesn’t count as spending">
        <option value={TRANSFER}>Transfer between my accounts</option>
        <option value={NOT_SPENDING}>Something else</option>
      </optgroup>
      {otherSides.length > 0 && (
        <optgroup label="Same money as">
          {otherSides.map((side) => (
            <option key={side.value} value={side.value}>
              {side.label}
            </option>
          ))}
        </optgroup>
      )}
      {accounts.length > 0 && (
        <optgroup label={transferLabel}>
          {accounts.map(({ id, name }) => (
            <option key={id} value={transferWith(id)}>
              {name}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
