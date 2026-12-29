"use client";

import { useMemo, useState } from "react";
import { Money } from "@/components/dashboard/money";
import { ThreadField, type Strand } from "@/components/dashboard/thread-field";
import {
  getSubtreeItemTotal,
  getTopLevelCategories,
  getTotalBudgeted,
  getTotalForCategory,
  isSavingsCategory,
} from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getUnassignedColor, resolveCategoryColor } from "@/lib/design-language";
import { summarizePlan } from "@/lib/plan-summary";
import { setPeriod, usePeriod } from "@/lib/url-state";
import { useElementWidth } from "@/lib/use-element-width";
import { cn, formatMoney, formatPercent } from "@/lib/utils";
import type { BudgetCategory, BudgetPlan } from "@/types/budget";

type Part = "spending" | "saving" | "leftover";

/** One thread stands for one of these, whichever gives a bundle worth looking at. */
const UNITS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000];
const MOST_THREADS = 170;
const THREAD_GAP = 1.75;
/** A label's height, so small categories still have room for a name. */
const ROW = 44;
const ROW_GAP = 8;

/** The month in one sentence, and the same month as threads: each a few dollars, each going somewhere. */
export function PlanOpening({ plan, order, activeId, onHover, onSelect }: {
  plan: BudgetPlan;
  order?: BudgetCategory[];
  activeId: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
}) {
  const { designLanguage } = useDesignLanguage();
  const period = usePeriod();
  const multiplier = period === "year" ? 12 : 1;
  const { income, spending, saving, leftover } = summarizePlan(plan, period);
  const [part, setPart] = useState<Part | null>(null);
  const [areaRef, width] = useElementWidth<HTMLDivElement>();

  const { strands, unit, height } = useMemo(() => {
    const monthly = income / multiplier;
    const whole = Math.max(monthly, getTotalBudgeted(plan), 1);
    const unit = UNITS.find((amount) => whole / amount <= MOST_THREADS) ?? UNITS[UNITS.length - 1];
    const rows = [
      ...(order ?? getTopLevelCategories(plan)).map((category) => ({
        id: category.id,
        name: category.name,
        part: (isSavingsCategory(plan, category.id) ? "saving" : "spending") as Part,
        color: resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage) as string | null,
        amount: getSubtreeItemTotal(plan, category.id),
      })),
      { id: "unassigned", name: "Unassigned", part: "spending" as Part, color: getUnassignedColor(designLanguage), amount: getTotalForCategory(plan, null) },
      { id: "leftover", name: "Yours to decide", part: "leftover" as Part, color: null, amount: leftover / multiplier },
    ].filter((row) => row.amount > 0);
    let top = 0;
    const strands = rows.map((row): Strand & typeof row => {
      const count = Math.max(1, Math.round(row.amount / unit));
      const tall = Math.max(ROW, count * THREAD_GAP);
      const middle = top + tall / 2;
      top += tall + ROW_GAP;
      return { ...row, count, middle };
    });
    return { strands, unit, height: Math.max(0, top - ROW_GAP) };
  }, [plan, order, designLanguage, income, leftover, multiplier]);

  const lit = strands.filter((strand) => (part ? strand.part === part : activeId ? strand.id === activeId : true));
  const isLit = (id: string) => lit.some((strand) => strand.id === id);
  const phrase = (name: Part) => ({ name, isDimmed: part !== null && part !== name, onLook: setPart });

  return (
    <div>
      <p
        data-tour="spending"
        className="delight-serif-display max-w-[21em] text-balance text-[clamp(1.75rem,7.6vw,2.5rem)] leading-[1.32] tracking-[-0.02em] sm:text-[clamp(2.25rem,4.7vw,3.75rem)] sm:leading-[1.25] beside:text-[clamp(1.75rem,7svh,3.75rem)]"
        onPointerLeave={() => setPart(null)}
      >
        Every{" "}
        <button
          type="button"
          aria-label={`Every ${period}. Show a ${period === "year" ? "month" : "year"} instead`}
          onClick={() => setPeriod(period === "year" ? "month" : "year")}
          className="rounded-md underline decoration-dotted decoration-[0.05em] underline-offset-[0.16em] outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring"
        >
          {period}
        </button>{" "}
        <Figure value={income} /> comes in.{" "}
        {spending > 0 && (
          <Phrase {...phrase("spending")}>
            <Figure value={spending} /> runs your life{saving > 0 || leftover > 0 ? "," : "."}
          </Phrase>
        )}{" "}
        {saving > 0 && (
          <Phrase {...phrase("saving")}>
            <Figure value={saving} /> goes to future you{leftover === 0 ? "." : ","}
          </Phrase>
        )}{" "}
        {leftover > 0 && (
          <Phrase {...phrase("leftover")}>
            and <Figure value={leftover} className="text-positive" /> is yours to decide.
          </Phrase>
        )}
        {leftover < 0 && (
          <>
            and that’s <Figure value={-leftover} /> more than comes in.
          </>
        )}
      </p>

      <div ref={areaRef} className="relative mt-10 sm:mt-14" style={{ height }} onPointerLeave={() => onHover(null)}>
        <ThreadField
          strands={strands}
          lit={lit.map((strand) => strand.id)}
          gap={THREAD_GAP}
          contentWidth={width}
          className="pointer-events-none absolute -top-6 left-1/2 h-[calc(100%+3rem)] w-screen -translate-x-1/2 text-foreground"
        />
        <ul aria-label="Breakdown">
          {strands.map((strand) => (
            <li
              key={strand.id}
              className="absolute right-0 w-[42%] sm:w-[27%]"
              style={{ top: strand.middle - ROW / 2, height: ROW }}
            >
              <button
                type="button"
                disabled={strand.color === null}
                onPointerEnter={(event) => event.pointerType === "mouse" && onHover(strand.id)}
                onFocus={(event) => event.currentTarget.matches(":focus-visible") && onHover(strand.id)}
                onBlur={() => onHover(null)}
                onClick={() => onSelect(strand.id)}
                className={cn(
                  "flex size-full flex-col justify-center rounded-lg pl-2 text-left leading-tight outline-none transition-opacity duration-200 focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:pl-4",
                  !isLit(strand.id) && "opacity-35",
                )}
              >
                <span className="min-w-0 truncate text-sm sm:text-base">{strand.name}</span>
                <span className="shrink-0 tabular-nums">
                  <span className="mr-2 text-xs text-muted-foreground max-sm:hidden">
                    {income > 0 && formatPercent(((strand.amount * multiplier) / income) * 100)}
                  </span>
                  <Money whole value={strand.amount * multiplier} className={cn("font-semibold [--number-flow-mask-height:0.1em]", strand.color === null && "text-positive")} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Each thread is {formatMoney(unit * multiplier)}.</p>
    </div>
  );
}

function Figure({ value, className }: { value: number; className?: string }) {
  return (
    <Money
      whole
      value={value}
      className={cn("font-sans font-semibold tracking-[-0.04em] tabular-nums [--number-flow-mask-height:0.08em]", className)}
    />
  );
}

/** Part of the sentence that lights its own threads. */
function Phrase({ name, isDimmed, onLook, children }: {
  name: Part;
  isDimmed: boolean;
  onLook: React.Dispatch<React.SetStateAction<Part | null>>;
  children: React.ReactNode;
}) {
  return (
    <span
      onPointerEnter={(event) => event.pointerType === "mouse" && onLook(name)}
      onClick={() => onLook((current) => (current === name ? null : name))}
      className={cn("cursor-default transition-opacity duration-200", isDimmed && "opacity-35")}
    >
      {children}
    </span>
  );
}
