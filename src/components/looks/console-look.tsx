"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { getAssets, getNetWorth, getNetWorthOutlook } from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { getItemsForCategory, getSubtreeCategoryIds, getSubtreeItemTotal, getTopLevelCategories } from "@/lib/budget-plan";
import { getDebts, monthsToDebtFree } from "@/lib/debt";
import { useDesignLanguage } from "@/lib/design-language-context";
import { resolveCategoryColor } from "@/lib/design-language";
import { parseAmount, parseQuickEntry } from "@/lib/money-input";
import { summarizePlan } from "@/lib/plan-summary";
import { getMonthlySpending, monthsToReach, projectNetWorth } from "@/lib/projection";
import { cn, formatCompactMoney, formatMonth, formatWholeMoney } from "@/lib/utils";
import type { BudgetLineItem, BudgetPlan } from "@/types/budget";

const HORIZON = 360;
const TEN_YEARS = 120;
const YEAR = new Date().getFullYear();

const project = (plan: BudgetPlan) => projectNetWorth({ ...getNetWorthOutlook(plan, HORIZON).netWorth, months: HORIZON });
const signed = (amount: number) => `${amount >= 0 ? "+" : "−"}${formatWholeMoney(Math.abs(amount))}`;

/** What a line would do, before it's done. */
type Reading =
  | { kind: "set"; item: BudgetLineItem; amount: number }
  | { kind: "add"; label: string; amount: number }
  | { kind: "undo" }
  | { kind: "redo" }
  | { kind: "pick"; item: BudgetLineItem };

function read(text: string, items: BudgetLineItem[]): Reading | null {
  const line = text.trim();
  if (!line) return null;
  if (/^(undo|redo)$/i.test(line)) return line.toLowerCase() === "undo" ? { kind: "undo" } : { kind: "redo" };
  const find = (name: string) => {
    const wanted = name.toLowerCase();
    return items.find((item) => item.label.toLowerCase() === wanted) ?? items.find((item) => item.label.toLowerCase().startsWith(wanted));
  };
  // "dining -50" and "dining +50" change what's there, "dining 300" replaces it
  const relative = line.match(/^(.+?)\s+([+\-−])\s*(\S.*)$/);
  if (relative) {
    const item = find(relative[1]);
    const change = parseAmount(relative[3]);
    if (item && change !== null) {
      return { kind: "set", item, amount: Math.max(0, item.amount + (relative[2] === "+" ? change : -change)) };
    }
  }
  const { label, amount } = parseQuickEntry(line);
  if (amount === null) {
    const item = find(line);
    return item ? { kind: "pick", item } : null;
  }
  const item = find(label);
  return item ? { kind: "set", item, amount } : { kind: "add", label, amount };
}

function apply(plan: BudgetPlan, reading: Reading | null): BudgetPlan {
  if (reading?.kind === "set") {
    return {
      ...plan,
      budgetItems: plan.budgetItems.map((item) => (item.id === reading.item.id ? { ...item, amount: reading.amount } : item)),
    };
  }
  if (reading?.kind === "add") {
    return {
      ...plan,
      budgetItems: [...plan.budgetItems, { id: "draft", label: reading.label, amount: reading.amount, categoryId: null, sortOrder: 999 }],
    };
  }
  return plan;
}

interface Entry {
  id: number;
  text: string;
  effect: string;
}

/** The whole plan on one screen, run by typing. Every line shows what it would do before you press Enter. */
export function ConsoleLook() {
  const { state, updateBudgetItem, addBudgetItem, undo, redo } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [log, setLog] = useState<Entry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // As it was when the console opened, so everything done since has something to be measured against
  const [opened] = useState(() => project(state));

  const groups = useMemo(
    () =>
      getTopLevelCategories(state)
        .map((category) => ({
          category,
          color: resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage),
          total: getSubtreeItemTotal(state, category.id),
          items: getSubtreeCategoryIds(state.categories, category.id)
            .flatMap((id) => getItemsForCategory(state, id))
            .sort((a, b) => b.amount - a.amount),
        }))
        .sort((a, b) => b.total - a.total),
    [state, designLanguage],
  );
  const loose = state.budgetItems.filter((item) => item.categoryId === null && item.amount > 0);
  const rows = [...groups.flatMap((group) => group.items), ...loose];
  const editable = rows.filter((item) => !item.fromPay && !item.debt);
  const largest = Math.max(1, ...rows.map((item) => item.amount));

  const reading = read(text, editable);
  const drafted = apply(state, reading);
  const now = useMemo(() => project(state), [state]);
  const values = drafted === state ? now : project(drafted);
  const isDrafting = drafted !== state;
  const figures = summarizePlan(drafted, "month");
  const before = summarizePlan(state, "month");
  const { money } = getNetWorthOutlook(drafted, 720);
  const free = monthsToReach(getMonthlySpending(drafted) * 300, money);
  const debtFree = monthsToDebtFree(drafted);
  const effect = values[TEN_YEARS] - now[TEN_YEARS];

  const describe = (): string => {
    if (!text.trim()) return "Try “dining 300”, “rent +100”, “gym 45” or “undo”. ↑ ↓ pick a line.";
    if (!reading) return "Name something, then an amount.";
    if (reading.kind === "undo" || reading.kind === "redo") return `Enter to ${reading.kind}.`;
    if (reading.kind === "pick") return `${reading.item.label} is ${formatWholeMoney(reading.item.amount)} a month. Add an amount to change it.`;
    const change = reading.kind === "set"
      ? `${reading.item.label} ${formatWholeMoney(reading.item.amount)} → ${formatWholeMoney(reading.amount)}`
      : `New: ${reading.label} ${formatWholeMoney(reading.amount)}`;
    return `${change}. By ${YEAR + 10}, ${signed(effect)}.`;
  };

  const run = () => {
    if (!reading || reading.kind === "pick") return;
    if (reading.kind === "undo") undo();
    else if (reading.kind === "redo") redo();
    else if (reading.kind === "set") updateBudgetItem(reading.item.id, reading.item.label, reading.amount);
    else addBudgetItem(null, reading.label, reading.amount);
    setLog((entries) => [
      { id: entries.length, text: text.trim(), effect: reading.kind === "set" || reading.kind === "add" ? signed(effect) : "" },
      ...entries,
    ]);
    setText("");
    setSelectedId(null);
  };

  const pick = (item: BudgetLineItem) => {
    setSelectedId(item.id);
    setText(`${item.label} `);
    inputRef.current?.focus();
  };
  const step = (direction: 1 | -1) => {
    const at = editable.findIndex((item) => item.id === selectedId);
    const next = editable[at === -1 ? (direction === 1 ? 0 : editable.length - 1) : (at + direction + editable.length) % editable.length];
    if (next) pick(next);
  };

  // Typing anywhere goes to the line
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, button, a") && event.key === " ") return;
      inputRef.current?.focus();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  const strip = [
    { label: "In", value: figures.income, change: figures.income - before.income },
    { label: "Living", value: figures.spending, change: figures.spending - before.spending },
    { label: "Kept", value: figures.saving, change: figures.saving - before.saving },
    { label: "Free", value: figures.leftover, change: figures.leftover - before.leftover },
    { label: "Worth now", value: getNetWorth(drafted), change: 0 },
    { label: `Worth ${YEAR + 10}`, value: values[TEN_YEARS], change: effect },
  ];
  const changedId = reading?.kind === "set" ? reading.item.id : null;

  return (
    <main className="flex min-h-dvh flex-col bg-background font-mono text-[13px] leading-5 text-foreground lg:h-dvh lg:overflow-hidden">
      <header className="flex shrink-0 items-stretch border-b border-border">
        <Link href="/" className="delight-serif-display flex items-center px-4 text-base font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring lg:border-r lg:border-border">
          Oversight
        </Link>
        <dl className="hidden flex-1 grid-cols-6 divide-x divide-border md:grid">
          {strip.map((figure) => (
            <Figure key={figure.label} {...figure} />
          ))}
        </dl>
      </header>
      <dl className="grid shrink-0 grid-cols-3 gap-px border-b border-border bg-border md:hidden">
        {strip.map((figure) => (
          <Figure key={figure.label} {...figure} />
        ))}
      </dl>

      <div className="grid min-h-0 flex-1 gap-px bg-border md:grid-cols-[minmax(17rem,21rem)_minmax(0,1fr)] xl:grid-cols-[23rem_minmax(0,1fr)_19rem]">
        <section aria-label="Ledger" className="order-2 overflow-y-auto bg-background md:order-none md:row-span-2 xl:row-span-1">
          <Heading title="Ledger" note="a month" />
          {groups.map(({ category, color, total, items }) => (
            <div key={category.id} className="border-b border-border pb-1.5">
              <p className="flex justify-between px-4 pb-0.5 pt-2 font-medium">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="size-2 shrink-0" style={{ background: color }} />
                  <span className="truncate">{category.name}</span>
                </span>
                <span className="tabular-nums">{formatWholeMoney(total)}</span>
              </p>
              {items.map((item) => (
                <Line
                  key={item.id}
                  item={item}
                  color={color}
                  share={item.amount / largest}
                  draft={changedId === item.id && reading?.kind === "set" ? reading.amount : null}
                  isSelected={(changedId ?? selectedId) === item.id}
                  onPick={editable.includes(item) ? () => pick(item) : undefined}
                />
              ))}
            </div>
          ))}
          {loose.map((item) => (
            <Line key={item.id} item={item} color="var(--muted-foreground)" share={item.amount / largest} draft={null} isSelected={selectedId === item.id} onPick={() => pick(item)} />
          ))}
        </section>

        <section aria-label="Net worth" className="order-1 flex min-h-72 flex-col bg-background md:order-none">
          <Heading title="Net worth" note="30 years, today’s dollars" />
          <Chart values={values} before={isDrafting ? now : opened} />
        </section>

        <aside className="order-3 overflow-y-auto bg-background md:order-none">
          <Heading title="Position" note={formatWholeMoney(getNetWorth(state))} />
          <ul className="border-b border-border py-1.5">
            {getAssets(state).map((asset) => (
              <Pair key={asset.id} label={asset.label} value={formatWholeMoney(asset.value)} />
            ))}
            {getDebts(state).map((item) => (
              <Pair key={item.id} label={item.label} value={`−${formatWholeMoney(item.debt.balance)}`} />
            ))}
          </ul>
          <Heading title="Ahead" />
          <ul className="border-b border-border py-1.5">
            {getDebts(state).length > 0 && <Pair label="Debt-free" value={debtFree === null ? "Later" : debtFree <= 0 ? "Now" : formatMonth(debtFree)} />}
            <Pair label="Work is optional" value={free === null ? "Later" : free <= 0 ? "Now" : formatMonth(free)} isLit={isDrafting} />
          </ul>
          <Heading title="Done here" note={log.length > 0 ? `${signed(now[TEN_YEARS] - opened[TEN_YEARS])} by ${YEAR + 10}` : undefined} />
          <ul className="py-1.5">
            {log.length === 0 && <li className="px-4 py-1 text-muted-foreground">Nothing yet.</li>}
            {log.map((entry) => (
              <Pair key={entry.id} label={entry.text} value={entry.effect} />
            ))}
          </ul>
        </aside>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          run();
        }}
        className="sticky bottom-0 shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom)]"
      >
        <p aria-live="polite" className={cn("truncate px-4 pt-2.5 text-xs", isDrafting ? "text-foreground" : "text-muted-foreground")}>
          {describe()}
        </p>
        <label className="flex h-12 items-center gap-3 px-4">
          <span aria-hidden="true" className={cn("transition-colors", isDrafting ? "text-positive" : "text-muted-foreground")}>›</span>
          <span className="sr-only">Command</span>
          <input
            ref={inputRef}
            value={text}
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(event) => {
              setText(event.target.value);
              setSelectedId(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") step(1);
              else if (event.key === "ArrowUp") step(-1);
              else if (event.key === "Escape") setText("");
              else return;
              event.preventDefault();
            }}
            placeholder="dining 300…"
            className="h-full min-w-0 flex-1 bg-transparent text-base caret-positive outline-none placeholder:text-muted-foreground/60"
          />
          <button type="submit" disabled={!reading || reading.kind === "pick"} className="h-9 rounded-md px-2 text-xs text-muted-foreground outline-none enabled:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11">
            Enter ↵
          </button>
        </label>
      </form>
    </main>
  );
}

function Heading({ title, note }: { title: string; note?: string }) {
  return (
    <h2 className="flex shrink-0 justify-between gap-4 border-b border-border px-4 py-2 text-xs text-muted-foreground">
      <span>{title}</span>
      <span className="tabular-nums">{note}</span>
    </h2>
  );
}

function Figure({ label, value, change }: { label: string; value: number; change: number }) {
  const isChanged = Math.round(change) !== 0;
  return (
    <div className="min-w-0 bg-background px-3 py-2.5 lg:px-4">
      <dt className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{label}</span>
        <span className={cn("tabular-nums text-foreground", !isChanged && "invisible")}>{isChanged ? signed(change) : ""}</span>
      </dt>
      <dd className="text-base font-medium tabular-nums lg:text-lg">{formatWholeMoney(value)}</dd>
    </div>
  );
}

function Pair({ label, value, isLit = false }: { label: string; value: string; isLit?: boolean }) {
  return (
    <li className="flex justify-between gap-4 px-4 py-0.5">
      <span className="min-w-0 truncate text-muted-foreground">{label}</span>
      <span className={cn("shrink-0 tabular-nums", isLit && "text-positive")}>{value}</span>
    </li>
  );
}

const CELLS = 14;

function Line({ item, color, share, draft, isSelected, onPick }: {
  item: BudgetLineItem;
  color: string;
  share: number;
  draft: number | null;
  isSelected: boolean;
  /** Left out for lines worked out from something else. */
  onPick?: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (isSelected) ref.current?.scrollIntoView({ block: "nearest" });
  }, [isSelected]);
  return (
    <button
      ref={ref}
      type="button"
      tabIndex={-1}
      disabled={!onPick}
      onClick={onPick}
      className={cn(
        "grid w-full grid-cols-[minmax(0,1fr)_auto_4.5rem] items-center gap-3 py-0.5 pl-8 pr-4 text-left enabled:hover:bg-muted pointer-coarse:min-h-11",
        isSelected && "bg-foreground text-background enabled:hover:bg-foreground",
      )}
    >
      <span className={cn("truncate", !isSelected && "text-muted-foreground")}>{item.label}</span>
      <span aria-hidden="true" className="flex gap-px">
        {Array.from({ length: CELLS }, (_, cell) => (
          <span key={cell} className="h-2 w-1" style={{ background: color, opacity: cell < Math.max(1, Math.round(share * CELLS)) ? 1 : 0.13 }} />
        ))}
      </span>
      <span className="text-right tabular-nums">{formatWholeMoney(draft ?? item.amount)}</span>
    </button>
  );
}

const CHART_LEFT = 16;
const CHART_RIGHT = 64;

/** Net worth as columns, one per quarter, with where it was before as a dotted line. */
function Chart({ values, before }: { values: number[]; before: number[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([{ contentRect }]) => setSize({ width: contentRect.width, height: contentRect.height }));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(...values, ...before, 1) * 1.06;
  const inner = Math.max(1, width - CHART_LEFT - CHART_RIGHT);
  const columns = Math.min(120, Math.floor(inner / 5));
  const monthOf = (column: number) => Math.round((column / Math.max(1, columns - 1)) * HORIZON);
  const xAt = (month: number) => CHART_LEFT + (month / HORIZON) * inner;
  const yAt = (value: number) => height - 24 - (Math.max(0, value) / top) * (height - 40);
  const rough = top / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const gap = [1, 2, 2.5, 5, 10].map((unit) => unit * power).find((unit) => unit >= rough)!;
  const lines = Array.from({ length: Math.floor(top / gap) }, (_, index) => (index + 1) * gap);
  const shown = at ?? TEN_YEARS;

  return (
    <div className="flex flex-1 flex-col">
      <p className="flex flex-wrap items-baseline gap-x-4 px-4 pt-4 tabular-nums">
        <span className="text-3xl font-medium tracking-tight sm:text-5xl">{formatWholeMoney(values[shown])}</span>
        <span className="text-muted-foreground">{formatMonth(shown)}</span>
        {Math.round(values[shown] - before[shown]) !== 0 && <span>{signed(values[shown] - before[shown])}</span>}
      </p>
      <div
        ref={ref}
        className="relative mt-4 min-h-64 flex-1 touch-pan-y"
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setAt(Math.round(Math.min(1, Math.max(0, (event.clientX - box.left - CHART_LEFT) / inner)) * HORIZON));
        }}
        onPointerLeave={() => setAt(null)}
      >
        {width > 0 && (
          <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="absolute inset-0" role="img" aria-label={`Net worth reaches ${formatWholeMoney(values[TEN_YEARS])} in ten years`}>
            {lines.map((amount) => (
              <g key={amount}>
                <line x1={CHART_LEFT} x2={width - CHART_RIGHT + 6} y1={yAt(amount)} y2={yAt(amount)} stroke="var(--border)" />
                <text x={width - CHART_RIGHT + 12} y={yAt(amount) + 4} className="fill-muted-foreground text-[11px]">{formatCompactMoney(amount)}</text>
              </g>
            ))}
            {Array.from({ length: columns }, (_, column) => {
              const month = monthOf(column);
              // What changed sits on top, solid when it's gained and hollow when it's spent
              const [low, high] = [values[month], before[month]].sort((a, b) => a - b);
              const isGain = values[month] >= before[month];
              const x = xAt(month) - 1.5;
              return (
                <g key={column}>
                  <rect x={x} y={yAt(low)} width={3} height={Math.max(1, height - 24 - yAt(low))} fill="var(--positive)" opacity={month <= shown ? 0.95 : 0.35} />
                  <rect x={x} y={yAt(high)} width={3} height={Math.max(0, yAt(low) - yAt(high))} fill="var(--foreground)" opacity={isGain ? 1 : 0.3} />
                </g>
              );
            })}
            <polyline
              points={Array.from({ length: 61 }, (_, index) => `${xAt(index * 6)},${yAt(before[index * 6])}`).join(" ")}
              fill="none"
              stroke="var(--foreground)"
              strokeWidth={1.5}
              strokeDasharray="1 4"
              strokeLinecap="round"
            />
            <line x1={xAt(shown)} x2={xAt(shown)} y1={8} y2={height - 24} stroke="var(--foreground)" opacity={0.5} />
            {[0, 10, 20, 30].map((years) => (
              <text key={years} x={xAt(years * 12)} y={height - 6} textAnchor={years === 0 ? "start" : years === 30 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
                {YEAR + years}
              </text>
            ))}
          </svg>
        )}
      </div>
    </div>
  );
}
