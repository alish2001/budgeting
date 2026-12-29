"use client";

import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { Reveal } from "@/components/dashboard/reveal";
import { Money } from "@/components/dashboard/money";
import { setCollapsed, useCollapsedSections } from "@/lib/collapsed-sections";
import { cn } from "@/lib/utils";

/** Sections sit on the page itself. Rows reach past its margin, so their text lines up with it. */
export const SECTION_CLASS = "min-w-0 rounded-xl";

/** Rows run side by side once there's room, so a long list stays short. */
export const ROWS_CLASS =
  "grid grid-cols-[minmax(0,1fr)] gap-x-8 sm:grid-cols-[repeat(2,minmax(0,1fr))] lg:gap-x-12";

const SPRING = { type: "spring", stiffness: 300, damping: 34 } as const;

/** A hairline that doubles as a chart: the lit part is the share. */
export function ShareRule({
  share,
  color,
  isQuiet,
  className,
}: {
  /** 0–1 */
  share: number;
  color: string;
  /** For rows, so they stay behind their heading. */
  isQuiet?: boolean;
  className?: string;
}) {
  return (
    <span aria-hidden="true" className={cn("block h-px bg-border", className)}>
      <motion.span
        className={cn("-mt-px block h-0.5 w-full", isQuiet && "opacity-55")}
        style={{ background: color, originX: 0 }}
        initial={{ scaleX: 0 }}
        animate={{ scaleX: Math.min(Math.max(share, 0), 1) }}
        transition={SPRING}
      />
    </span>
  );
}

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
    <section aria-label={name} className={SECTION_CLASS}>
      <header
        className="cursor-pointer px-2.5"
        onClick={(event) => toggleFromHeader(event, toggle)}
      >
        <div className="flex min-h-11 items-center gap-2.5">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={isOutlined ? { border: `2px solid ${color}` } : { backgroundColor: color }}
            aria-hidden="true"
          />
          <h2 className="min-w-0 flex-1 text-lg font-semibold tracking-tight">
            <SectionToggle name={name} isExpanded={isExpanded} onToggle={toggle} />
          </h2>
          <Money value={total} className="text-lg font-semibold tabular-nums tracking-tight" />
        </div>
        <span aria-hidden="true" className="block h-px bg-border" />
      </header>
      <AnimatePresence initial={false}>
        {isExpanded && <Reveal key="body">{children}</Reveal>}
      </AnimatePresence>
    </section>
  );
}
