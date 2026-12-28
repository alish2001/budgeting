"use client";

import { useMemo } from "react";
import { motion } from "framer-motion";
import type { BudgetPlan } from "@/types/budget";
import {
  getEffectiveTarget,
  getSubtreeItemTotal,
  getTopLevelCategories,
  getTotalBudgeted,
  getTotalForCategory,
  getTotalIncome,
} from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getUnassignedColor, resolveCategoryColor } from "@/lib/design-language";
import { cn, formatMoney, formatPercent } from "@/lib/utils";

const SPRING = { type: "spring", stiffness: 260, damping: 32 } as const;

interface Segment {
  id: string;
  name: string;
  color: string;
  amount: number;
  start: number;
  fraction: number;
}

interface AllocationBarProps {
  plan: BudgetPlan;
  activeId?: string | null;
  onHover?: (id: string | null) => void;
  onSelect?: (id: string) => void;
}

/**
 * All income as one bar, split by category. Segments move with transforms
 * only, so the bar keeps up while an amount is being dragged.
 */
export function AllocationBar({ plan, activeId, onHover, onSelect }: AllocationBarProps) {
  const { designLanguage } = useDesignLanguage();
  const income = getTotalIncome(plan);
  const budgeted = getTotalBudgeted(plan);
  const whole = Math.max(income, budgeted);

  const segments = useMemo<Segment[]>(() => {
    if (whole <= 0) return [];
    const parts = getTopLevelCategories(plan).map((category) => ({
      id: category.id,
      name: category.name,
      color: resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage),
      amount: getSubtreeItemTotal(plan, category.id),
    }));
    parts.push({
      id: "unassigned",
      name: "Unassigned",
      color: getUnassignedColor(designLanguage),
      amount: getTotalForCategory(plan, null),
    });
    return parts.map((part, index) => ({
      ...part,
      start: parts.slice(0, index).reduce((sum, prior) => sum + prior.amount, 0) / whole,
      fraction: part.amount / whole,
    }));
  }, [plan, designLanguage, whole]);

  const shareOfIncome = (amount: number) => formatPercent((amount / (income || whole)) * 100);
  const leftover = income - budgeted;
  const leftoverFraction = whole > 0 ? leftover / whole : 0;

  const targets = getTopLevelCategories(plan)
    .map((category) => ({
      id: category.id,
      color: resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage),
      value: getEffectiveTarget(plan, category.id),
    }))
    .filter((target) => target.value > 0);
  const targetWhole = Math.max(
    100,
    targets.reduce((sum, target) => sum + target.value, 0),
  );
  // The target strip describes shares of income, so it shrinks with income's
  // share of the bar when the plan overspends.
  const incomeFraction = whole > 0 ? income / whole : 1;

  return (
    <div>
      <div
        className="relative h-14 overflow-hidden rounded-xl border border-border bg-card sm:h-16"
        onPointerLeave={() => onHover?.(null)}
      >
        <div className="hatched absolute inset-0" aria-hidden="true" />
        {segments.map((segment) => {
          const isDimmed = activeId != null && activeId !== segment.id;
          return (
            <motion.div
              key={segment.id}
              aria-hidden="true"
              className="absolute inset-0"
              style={{ backgroundColor: segment.color, originX: 0 }}
              initial={{ x: `${segment.start * 100}%`, scaleX: 0 }}
              animate={{
                x: `${segment.start * 100}%`,
                scaleX: segment.fraction,
                opacity: isDimmed ? 0.28 : 1,
              }}
              transition={{ ...SPRING, opacity: { duration: 0.15 } }}
            />
          );
        })}
        {segments.map((segment) =>
          segment.fraction <= 0 ? null : (
            <motion.div
              key={segment.id}
              className="pointer-events-none absolute inset-0"
              initial={{ x: `${segment.start * 100}%`, opacity: 0 }}
              animate={{ x: `${segment.start * 100}%`, opacity: 1 }}
              transition={{ ...SPRING, opacity: { duration: 0.2, delay: 0.15 } }}
            >
              <button
                type="button"
                tabIndex={onSelect ? 0 : -1}
                onPointerEnter={() => onHover?.(segment.id)}
                onFocus={() => onHover?.(segment.id)}
                onBlur={() => onHover?.(null)}
                onClick={() => onSelect?.(segment.id)}
                aria-label={`${segment.name}: ${formatMoney(segment.amount)}, ${shareOfIncome(segment.amount)}`}
                style={{ width: `${segment.fraction * 100}%` }}
                className={cn(
                  "pointer-events-auto @container flex h-full min-w-0 flex-col justify-center overflow-hidden border-r-2 border-card px-2.5 sm:px-3 text-left text-white outline-none",
                  "focus-visible:shadow-[inset_0_0_0_2px_white]",
                  onSelect ? "cursor-pointer" : "cursor-default",
                )}
              >
                {segment.fraction > 0.1 && (
                  <>
                    <span className="hidden truncate text-xs font-semibold @min-[4.5rem]:block [text-shadow:0_1px_2px_rgb(0_0_0/0.35)] sm:text-sm">
                      {segment.name}
                    </span>
                    <span className="text-xs tabular-nums [text-shadow:0_1px_2px_rgb(0_0_0/0.35)]">
                      {shareOfIncome(segment.amount)}
                    </span>
                  </>
                )}
              </button>
            </motion.div>
          ),
        )}
        {leftoverFraction > 0.18 && (
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            initial={false}
            animate={{ x: `${(1 - leftoverFraction) * 100}%` }}
            transition={SPRING}
          >
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 whitespace-nowrap rounded bg-card px-1.5 py-0.5 text-xs text-muted-foreground sm:left-3 sm:text-sm">
              Left over
            </span>
          </motion.div>
        )}
        {incomeFraction < 1 && (
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            initial={false}
            animate={{ x: `${incomeFraction * 100}%` }}
            transition={SPRING}
          >
            <div className="h-full w-0.5 bg-foreground" />
          </motion.div>
        )}
      </div>

      {targets.length > 0 && (
        <div className="mt-1.5 flex h-1 gap-0.5" aria-hidden="true" title="Your targets">
          {targets.map((target) => (
            <div
              key={target.id}
              className="h-full rounded-full"
              style={{
                backgroundColor: target.color,
                opacity: activeId != null && activeId !== target.id ? 0.2 : 0.55,
                width: `${(target.value / targetWhole) * incomeFraction * 100}%`,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
