"use client";

import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { Reveal } from "@/components/dashboard/reveal";
import { Money } from "@/components/dashboard/money";
import { setCollapsed, useCollapsedSections } from "@/lib/collapsed-sections";
import { cn } from "@/lib/utils";

/** Each top-level section is a card of its own; what’s nested in it is a box inside. */
export const CARD_CLASS = "min-w-0 overflow-clip rounded-2xl border border-border bg-card";

/** Where a line's own text starts. The space before it holds the dot, the handle or the plus. */
export const GUTTER_CLASS = "pl-9";

/**
 * The same columns on every line, whatever its level: name, bar, share, amount.
 * All but the name have a set width and `--end` makes up for how far a box is
 * set in, so they line up from card to card.
 */
export const COLUMNS_CLASS =
  "grid grid-cols-[minmax(0,1fr)_2rem_5.75rem] items-center gap-x-2 pr-[var(--end,1.25rem)] sm:grid-cols-[minmax(0,1fr)_8rem_3rem_7rem] sm:gap-x-3 lg:grid-cols-[minmax(0,1fr)_22rem_3rem_7.5rem]";

const SPRING = { type: "spring", stiffness: 300, damping: 34 } as const;

/** The last three columns. */
export function Figures({
  bar,
  color,
  percent,
  isHeading,
  target,
  children,
}: {
  /** 0–1 of the column. */
  bar: number;
  color: string;
  percent: string;
  isHeading?: boolean;
  /** 0–1 of the column. */
  target?: number;
  children: React.ReactNode;
}) {
  return (
    <>
      <span aria-hidden="true" className="relative max-sm:hidden">
        <motion.span
          className={cn("block w-full rounded-full", isHeading ? "h-1.5" : "h-1 opacity-60")}
          style={{ background: color, originX: 0 }}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: Math.min(Math.max(bar, 0), 1) }}
          transition={SPRING}
        />
        {target !== undefined && target > 0 && (
          <span
            className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground"
            style={{ left: `calc(${Math.min(target, 1) * 100}% - 1px)` }}
          />
        )}
      </span>
      <span className="text-right text-xs tabular-nums text-muted-foreground">{percent}</span>
      <span className="justify-self-end whitespace-nowrap tabular-nums">{children}</span>
    </>
  );
}

/** The heading's dot. Where the section can be dragged, it makes way for the handle. */
export function SectionDot({
  color,
  isOutlined,
  className,
}: {
  color: string;
  isOutlined?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute left-4.5 top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full",
        className,
      )}
      style={isOutlined ? { border: `2px solid ${color}` } : { backgroundColor: color }}
    />
  );
}

/** Always in the gutter of the line it moves, inside the part that lights up. */
export const HANDLE_CLASS =
  "absolute left-4.5 top-1/2 z-10 flex h-8 w-6 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded text-muted-foreground opacity-0 outline-none transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing pointer-coarse:hidden";

/** A name that folds its section away. */
export function SectionToggle({
  name,
  isExpanded,
  onToggle,
}: {
  name: string;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isExpanded}
      className="flex min-h-9 max-w-full items-center gap-1.5 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
    >
      <span className="truncate">{name}</span>
      <ChevronDown
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
          !isExpanded && "-rotate-90",
        )}
      />
    </button>
  );
}

/** For a header's `onClick`: the whole line folds the section, not just its name. */
export function toggleFromHeader(event: React.MouseEvent, onToggle: () => void) {
  if (!(event.target instanceof Element)) return;
  // An open menu's items are children in React's eyes only.
  if (!event.currentTarget.contains(event.target)) return;
  if (!event.target.closest("button, input")) onToggle();
}

interface PlanSectionProps {
  /** Remembers whether it's folded. */
  id: string;
  name: string;
  color: string;
  /** A ring rather than a dot, for balances rather than monthly money. */
  isOutlined?: boolean;
  total: number;
  children: React.ReactNode;
}

/** A section without a menu: name on the left, total on the right, rows below. */
export function PlanSection({ id, name, color, isOutlined, total, children }: PlanSectionProps) {
  const isExpanded = !useCollapsedSections().includes(id);
  const toggle = () => setCollapsed([id], isExpanded);

  return (
    <section aria-label={name} className="min-w-0">
      <header
        className="cursor-pointer bg-muted/60"
        onClick={(event) => toggleFromHeader(event, toggle)}
      >
        <div className={cn("relative min-h-13", GUTTER_CLASS, COLUMNS_CLASS)}>
          <SectionDot color={color} isOutlined={isOutlined} />
          <h2 className="min-w-0 text-base font-semibold tracking-tight">
            <SectionToggle name={name} isExpanded={isExpanded} onToggle={toggle} />
          </h2>
          <Money
            value={total}
            className="col-start-3 justify-self-end text-base font-semibold tabular-nums tracking-tight sm:col-start-4"
          />
        </div>
      </header>
      <AnimatePresence initial={false}>
        {isExpanded && <Reveal key="body">{children}</Reveal>}
      </AnimatePresence>
    </section>
  );
}
