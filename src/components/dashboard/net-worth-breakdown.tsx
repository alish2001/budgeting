"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { ChevronDown, Landmark, PiggyBank, type LucideIcon } from "lucide-react";
import { UNLISTED, useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Reveal } from "@/components/dashboard/ledger-row";
import { Money } from "@/components/dashboard/money";
import {
  ASSET_KINDS,
  ASSET_KIND_ORDER,
  describeRate,
  getAssets,
  getNetWorth,
  getTotalOwned,
  getUnlisted,
} from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { getDebts, getTotalOwed, toLoan } from "@/lib/debt";
import { getCategoryPalette, getGradientEnd } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import { loanPayoff } from "@/lib/loan";
import { cn, formatMonth, formatPercent, formatWholeMoney } from "@/lib/utils";

/** Longer groups fold, so an imported set of accounts doesn't bury the page. */
const MAX_ROWS = 4;

interface Row {
  id: string;
  label: string;
  detail: string;
  isWarning?: boolean;
  value: number;
  open: () => void;
}

interface Group {
  id: string;
  /** Unset when the column's own heading says it all. */
  label?: string;
  side: "own" | "owe";
  /** Any CSS colour, plus where its gradient ends. */
  color: [string, string];
  rows: Row[];
}

const sum = (rows: Row[]) => rows.reduce((total, row) => total + row.value, 0);

/** What today's net worth is made of: everything you own, over everything you owe. */
export function NetWorthBreakdown() {
  const { state } = useBudget();
  const { openAsset, openDebt } = useDetailDialogs();
  const { designLanguage } = useDesignLanguage();
  /** The row, or whole group, being pointed at in the bars or the lists. */
  const [activeId, setActiveId] = useState<string | null>(null);
  const barsRef = useRef<HTMLDivElement>(null);
  const owned = getTotalOwned(state);
  const owed = getTotalOwed(state);
  const netWorth = getNetWorth(state);
  const unlisted = getUnlisted(state);

  // Kinds keep the palette's own order, which was checked for neighbours.
  const palette = getCategoryPalette(designLanguage);
  const assets = getAssets(state);
  const own: Group[] = ASSET_KIND_ORDER.map((kind, index) => ({
    id: kind,
    label: ASSET_KINDS[kind].label,
    side: "own" as const,
    color: [palette[index], getGradientEnd(palette[index])] as [string, string],
    rows: assets
      .filter((asset) => asset.kind === kind)
      .map((asset) => ({
        id: asset.id,
        label: asset.label,
        detail: describeRate(asset, state.settings),
        value: asset.value,
        open: () => openAsset(asset.id),
      })),
  }));
  own.push({
    id: "rest",
    label: "Everything else",
    side: "own",
    color: ["var(--track)", "var(--track)"],
    rows:
      unlisted === 0
        ? []
        : [
            {
              id: UNLISTED,
              label: "Not listed yet",
              detail: "The rest of the net worth you entered",
              value: unlisted,
              open: () => openAsset(UNLISTED),
            },
          ],
  });
  const owe: Group = {
    id: "debts",
    side: "owe",
    color: ["var(--negative)", "var(--negative)"],
    rows: getDebts(state).map((item) => {
      const payoff = loanPayoff(toLoan(item));
      const outlook = payoff ? `Paid off ${formatMonth(payoff.months)}` : "Payment doesn’t cover the interest";
      return {
        id: item.id,
        label: item.label,
        detail: `${item.debt.annualRate}% · ${outlook}`,
        isWarning: !payoff,
        value: item.debt.balance,
        open: () => openDebt(item.id),
      };
    }),
  };
  const ownGroups = own.filter((group) => group.rows.length > 0);
  const groups = owe.rows.length > 0 ? [...ownGroups, owe] : ownGroups;
  const drawn = ownGroups.reduce((total, group) => total + Math.max(0, sum(group.rows)), 0);
  const scale = Math.max(drawn, owed);

  // A tap has no "leave", so what it picked stays until the next tap elsewhere.
  useEffect(() => {
    if (activeId === null) return;
    const clear = (event: PointerEvent) => {
      if (!barsRef.current?.contains(event.target as Node)) setActiveId(null);
    };
    document.addEventListener("pointerdown", clear);
    return () => document.removeEventListener("pointerdown", clear);
  }, [activeId]);

  const active = describeActive(groups, activeId);
  const bars = { activeId, scale, onPick: setActiveId };
  const lists = { activeId, onPick: setActiveId };

  return (
    <section aria-label="Net worth today" className="bg-card p-4 sm:p-6 lg:col-span-2">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold leading-7">{active?.label ?? "Net worth today"}</h2>
          <p className={cn("truncate text-sm text-muted-foreground", active?.isWarning && "text-negative")}>
            {active?.detail ??
              (owed > 0
                ? `${formatWholeMoney(owned)} owned, ${formatWholeMoney(owed)} owed`
                : "Everything you own")}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <Money
            whole
            value={active ? active.value : netWorth}
            className="block text-xl font-semibold leading-7 tabular-nums tracking-tight"
          />
          {active && (
            <p className="text-sm tabular-nums text-muted-foreground">{active.share}</p>
          )}
        </div>
      </header>

      {scale > 0 && (
        <div
          ref={barsRef}
          aria-hidden="true"
          data-testid="net-worth-bars"
          className="mt-2 cursor-pointer touch-pan-y select-none"
          onPointerLeave={(event) => event.pointerType === "mouse" && setActiveId(null)}
          onPointerCancel={() => setActiveId(null)}
        >
          <Bar {...bars} groups={ownGroups} className="pb-[3px] pt-2 [--bar:1.5rem]" />
          {owed > 0 && <Bar {...bars} groups={[owe]} className="pb-2 pt-[3px] [--bar:0.75rem]" />}
        </div>
      )}

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-6 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
        <Side
          {...lists}
          title="You own"
          noun="asset"
          total={owned}
          groups={ownGroups}
          addLabel="Add asset"
          AddIcon={PiggyBank}
          addColor="var(--positive)"
          onAdd={() => openAsset()}
        />
        <Side
          {...lists}
          title="You owe"
          noun="debt"
          total={owed}
          groups={owe.rows.length > 0 ? [owe] : []}
          addLabel="Add debt"
          AddIcon={Landmark}
          addColor="var(--negative)"
          onAdd={() => openDebt()}
        />
      </div>
    </section>
  );
}

/** What the heading says while something is pointed at. */
function describeActive(groups: Group[], activeId: string | null) {
  for (const group of groups) {
    const whole = groups
      .filter(({ side }) => side === group.side)
      .reduce((total, { rows }) => total + sum(rows), 0);
    const share = (value: number) =>
      whole > 0 && value > 0
        ? `${formatPercent((value / whole) * 100)} of what you ${group.side}`
        : "";
    if (group.id === activeId && group.label) {
      const value = sum(group.rows);
      const names = group.rows.map((row) => row.label).join(", ");
      return { label: group.label, detail: names, isWarning: false, value, share: share(value) };
    }
    const row = group.rows.find(({ id }) => id === activeId);
    if (row) {
      const kind = group.label && row.id !== UNLISTED ? `${group.label} · ` : "";
      return { ...row, detail: `${kind}${row.detail}`, share: share(row.value) };
    }
  }
  return null;
}

/**
 * One segment per asset or debt. Pointing anywhere along it picks the nearest
 * one, so even a sliver can be reached by sliding a finger.
 */
function Bar({
  groups,
  scale,
  activeId,
  onPick,
  className,
}: {
  groups: Group[];
  scale: number;
  activeId: string | null;
  onPick: (id: string) => void;
  className?: string;
}) {
  const pointerType = useRef("mouse");
  const shown = groups
    .map((group) => ({ ...group, rows: group.rows.filter((row) => row.value > 0) }))
    .filter((group) => group.rows.length > 0);
  if (shown.length === 0) return null;

  const findNearest = (event: React.MouseEvent<HTMLDivElement>): string | undefined => {
    let nearest: string | undefined;
    let shortest = Infinity;
    for (const part of event.currentTarget.querySelectorAll<HTMLElement>("[data-part]")) {
      const { left, right } = part.getBoundingClientRect();
      const distance = Math.max(left - event.clientX, event.clientX - right, 0);
      if (distance < shortest) {
        shortest = distance;
        nearest = part.dataset.part;
      }
    }
    return nearest;
  };
  const pick = (event: React.PointerEvent<HTMLDivElement>) => {
    pointerType.current = event.pointerType;
    const id = findNearest(event);
    if (id) onPick(id);
  };

  return (
    <div
      className={cn("flex gap-[3px]", className)}
      style={{ width: `${(shown.reduce((total, group) => total + sum(group.rows), 0) / scale) * 100}%` }}
      onPointerDown={pick}
      onPointerMove={pick}
      onClick={(event) => {
        // A finger is only looking; the list below is where it opens things.
        if (pointerType.current === "touch") return;
        const id = findNearest(event);
        shown.flatMap((group) => group.rows).find((row) => row.id === id)?.open();
      }}
    >
      {shown.map((group) => (
        <div
          key={group.id}
          className="flex min-w-0 gap-px overflow-hidden rounded-md"
          style={{ flex: `${sum(group.rows)} 1 0` }}
        >
          {group.rows.map((row) => (
            <span
              key={row.id}
              data-part={row.id}
              className="h-[var(--bar)] min-w-[2px] transition-opacity duration-150"
              style={{
                flex: `${row.value} 1 0`,
                background: `linear-gradient(90deg, ${group.color[0]}, ${group.color[1]})`,
                opacity: activeId === null || activeId === row.id || activeId === group.id ? 1 : 0.3,
              }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

interface ListProps {
  activeId: string | null;
  onPick: (id: string | null) => void;
}

/** Lights up a row's part of the bar. Taps skip it: they open the row instead. */
function pointAt(id: string, onPick: ListProps["onPick"]) {
  return {
    onPointerEnter: (event: React.PointerEvent) => event.pointerType === "mouse" && onPick(id),
    onPointerLeave: (event: React.PointerEvent) => event.pointerType === "mouse" && onPick(null),
    onFocus: (event: React.FocusEvent) => event.currentTarget.matches(":focus-visible") && onPick(id),
    onBlur: () => onPick(null),
  };
}

function Side({
  title,
  noun,
  total,
  groups,
  addLabel,
  AddIcon,
  addColor,
  onAdd,
  ...lists
}: ListProps & {
  title: string;
  noun: string;
  total: number;
  groups: Group[];
  addLabel: string;
  AddIcon: LucideIcon;
  addColor: string;
  onAdd: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <h3 className="flex items-baseline justify-between gap-4 border-b border-border pb-2 text-sm font-medium">
        {title}
        <Money whole value={total} className="tabular-nums" />
      </h3>
      {groups.map((group) => (
        <GroupRows key={group.id} {...lists} noun={noun} group={group} />
      ))}
      <button
        type="button"
        onClick={onAdd}
        className="-mx-2.5 mt-1 flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-12"
      >
        <AddIcon className="size-4" style={{ color: addColor }} aria-hidden="true" />
        {addLabel}
      </button>
    </div>
  );
}

function GroupRows({ group, noun, activeId, onPick }: ListProps & { group: Group; noun: string }) {
  const [isOpen, setIsOpen] = useState(false);
  // Folding a single row away would take as much room as the row.
  const folds = group.rows.length > MAX_ROWS + 1;
  const rows = folds && !isOpen ? group.rows.slice(0, MAX_ROWS) : group.rows;
  const hidden = group.rows.slice(MAX_ROWS);

  return (
    <div className="pt-2">
      {group.label && (
        <div
          {...pointAt(group.id, onPick)}
          className="flex items-center gap-2 pb-0.5 pt-1.5 text-xs text-muted-foreground"
        >
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ background: `linear-gradient(135deg, ${group.color[0]}, ${group.color[1]})` }}
          />
          <h4 className="flex-1 truncate">{group.label}</h4>
          {group.rows.length > 1 && <span className="tabular-nums">{formatWholeMoney(sum(group.rows))}</span>}
        </div>
      )}
      <AnimatePresence initial={false}>
        {rows.map((row) => (
          <Reveal key={row.id}>
            <button
              type="button"
              onClick={row.open}
              {...pointAt(row.id, onPick)}
              aria-label={`Edit ${noun} ${row.label}: ${formatWholeMoney(row.value)}. ${row.detail}`}
              className={cn(
                "-mx-2.5 flex min-h-12 w-[calc(100%+1.25rem)] items-center justify-between gap-4 rounded-lg px-2.5 py-1 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                activeId === row.id && "bg-muted/60",
              )}
            >
              <span className="min-w-0">
                <span className="block truncate">{row.label}</span>
                <span
                  className={cn("block text-xs", row.isWarning ? "text-negative" : "text-muted-foreground")}
                >
                  {row.detail}
                </span>
              </span>
              <span className="shrink-0 font-medium tabular-nums">{formatWholeMoney(row.value)}</span>
            </button>
          </Reveal>
        ))}
      </AnimatePresence>
      {folds && (
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
          className="-mx-2.5 flex h-10 w-[calc(100%+1.25rem)] items-center gap-2 rounded-lg px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-12"
        >
          <ChevronDown
            aria-hidden="true"
            className={cn("size-4 transition-transform duration-150", isOpen && "rotate-180")}
          />
          <span className="flex-1 text-left">{isOpen ? "Show fewer" : `${hidden.length} more`}</span>
          {!isOpen && <span className="tabular-nums">{formatWholeMoney(sum(hidden))}</span>}
        </button>
      )}
    </div>
  );
}
