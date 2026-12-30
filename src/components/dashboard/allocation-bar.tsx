"use client";

import { useId, useMemo } from "react";
import { motion } from "framer-motion";
import type { BudgetCategory, BudgetPlan } from "@/types/budget";
import { Money } from "@/components/dashboard/money";
import {
  areTargetsShown,
  getEffectiveTarget,
  getSubtreeItemTotal,
  getTopLevelCategories,
  getTotalBudgeted,
  isTransferCategory,
  getTotalForCategory,
  getTotalIncome,
} from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getGradientEnd, getUnassignedColor, resolveCategoryColor } from "@/lib/design-language";
import { usePeriod } from "@/lib/url-state";
import { useElementWidth } from "@/lib/use-element-width";
import { useTweened } from "@/lib/use-tweened";
import { cn, formatPercent } from "@/lib/utils";

const HEIGHT = 24;
const GAP = 3;
const LEFTOVER = "leftover";

interface Part {
  id: string;
  name: string;
  /** Null for money that has no job yet. */
  color: string | null;
  amount: number;
  target: number;
}

interface AllocationBarProps {
  plan: BudgetPlan;
  /** The categories in the order to show them. Defaults to the plan’s own. */
  order?: BudgetCategory[];
  activeId?: string | null;
  onHover?: (id: string | null) => void;
  onSelect?: (id: string) => void;
}

/** All income as one bar, split by category, with a legend that carries the figures. */
export function AllocationBar({ plan, order, activeId, onHover, onSelect }: AllocationBarProps) {
  const { designLanguage } = useDesignLanguage();
  const multiplier = usePeriod() === "year" ? 12 : 1;
  const gradientId = useId().replace(/\W/g, "");
  const [containerRef, width] = useElementWidth<HTMLDivElement>();
  const income = getTotalIncome(plan);
  const budgeted = getTotalBudgeted(plan);
  const whole = Math.max(income, budgeted);
  const showsTargets = areTargetsShown(plan);

  const parts = useMemo<Part[]>(
    () =>
      [
        ...(order ?? getTopLevelCategories(plan)).filter(({ id }) => !isTransferCategory(plan, id)).map((category) => ({
          id: category.id,
          name: category.name,
          color: resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage),
          amount: getSubtreeItemTotal(plan, category.id),
          target: getEffectiveTarget(plan, category.id),
        })),
        {
          id: "unassigned",
          name: "Unassigned",
          color: getUnassignedColor(designLanguage),
          amount: getTotalForCategory(plan, null),
          target: 0,
        },
        { id: LEFTOVER, name: "Left over", color: null, amount: income - budgeted, target: 0 },
      ].filter((part) => part.amount > 0),
    [plan, order, designLanguage, income, budgeted],
  );

  const target = useMemo(() => {
    const values: Record<string, number> = { income: whole > 0 ? income / whole : 1 };
    let start = 0;
    for (const part of parts) {
      values[`${part.id}.x`] = start;
      values[`${part.id}.w`] = part.amount / whole;
      start += part.amount / whole;
    }
    return values;
  }, [parts, income, whole]);
  const tweened = useTweened(target, 0.0005);
  // Parts that appeared this frame aren't in the tween yet.
  const at = (key: string) => tweened[key] ?? target[key] ?? 0;

  if (whole <= 0) return null;

  const isDimmed = (id: string) => activeId != null && activeId !== id;

  return (
    <div onPointerLeave={() => onHover?.(null)}>
      <div ref={containerRef} style={{ height: HEIGHT }}>
        {width > 0 && (
          <motion.svg
            width={width}
            height={HEIGHT}
            aria-hidden="true"
            className="block overflow-visible"
            initial={{ clipPath: "inset(-8px 100% -8px 0px)" }}
            animate={{ clipPath: "inset(-8px 0% -8px 0px)" }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          >
            {parts.map((part, index) => {
              const x = at(`${part.id}.x`) * width;
              const isLast = index === parts.length - 1;
              const partWidth = Math.max(2, at(`${part.id}.w`) * width - (isLast ? 0 : GAP));
              return (
                <g
                  key={part.id}
                  style={{ opacity: isDimmed(part.id) ? 0.3 : 1, transition: "opacity 150ms" }}
                  onPointerEnter={() => onHover?.(part.id)}
                  onClick={() => part.color && onSelect?.(part.id)}
                  className={cn(onSelect && part.color && "cursor-pointer")}
                >
                  {part.color && (
                    <linearGradient id={`${gradientId}-${index}`}>
                      <stop offset="0%" stopColor={part.color} />
                      <stop offset="100%" stopColor={getGradientEnd(part.color)} />
                    </linearGradient>
                  )}
                  <rect
                    x={x}
                    width={partWidth}
                    height={HEIGHT}
                    rx={Math.min(7, partWidth / 2)}
                    fill={part.color ? `url(#${gradientId}-${index})` : "var(--track)"}
                  />
                  {/* A taller area to point at than the bar itself */}
                  <rect x={x} y={-10} width={partWidth} height={HEIGHT + 20} fill="transparent" />
                </g>
              );
            })}
            {income < whole && income > 0 && (
              <rect x={at("income") * width - 1} y={-5} width={2} height={HEIGHT + 10} rx={1} fill="var(--foreground)" />
            )}
          </motion.svg>
        )}
      </div>

      <ul
        aria-label="Breakdown"
        className="-mx-2.5 mt-4 grid grid-cols-2 gap-y-1 sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]"
      >
        {parts.map((part) => {
          const content = (
            <>
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="size-2.5 shrink-0 rounded-full"
                  style={{
                    background: part.color
                      ? `linear-gradient(135deg, ${part.color}, ${getGradientEnd(part.color)})`
                      : "var(--track)",
                  }}
                />
                <span className="truncate">{part.name}</span>
              </span>
              <span className="mt-0.5 flex items-baseline gap-2 pl-[1.125rem] tabular-nums">
                <Money whole value={part.amount * multiplier} className="font-semibold tracking-tight" />
                <span className="text-xs text-muted-foreground">
                  {formatPercent((part.amount / (income || whole)) * 100)}
                </span>
              </span>
              {showsTargets && part.target > 0 && (
                <span className="block pl-[1.125rem] text-xs tabular-nums text-muted-foreground">
                  Target {part.target}%
                </span>
              )}
            </>
          );
          const className = "block w-full rounded-lg px-2.5 py-1.5 text-left transition-opacity duration-150";
          return (
            <li
              key={part.id}
              className="min-w-0"
              style={{ opacity: isDimmed(part.id) ? 0.45 : 1 }}
              onPointerEnter={() => onHover?.(part.id)}
            >
              {onSelect && part.color ? (
                <button
                  type="button"
                  onClick={() => onSelect(part.id)}
                  // Keyboard only: a tap also focuses, and would leave the rest dimmed.
                  onFocus={(event) => event.currentTarget.matches(":focus-visible") && onHover?.(part.id)}
                  onBlur={() => onHover?.(null)}
                  className={cn(className, "outline-none focus-visible:ring-2 focus-visible:ring-ring")}
                >
                  {content}
                </button>
              ) : (
                <div className={className}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
