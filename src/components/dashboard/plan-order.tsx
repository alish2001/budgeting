"use client";

import { createContext, useContext, useMemo, useState } from "react";
import type { BudgetCategory, BudgetLineItem, BudgetPlan } from "@/types/budget";
import {
  areTargetsShown,
  getChildCategories,
  getEffectiveTarget,
  getItemsForCategory,
  getSubtreeItemTotal,
  getTopLevelCategories,
  getTotalBudgeted,
  getTotalIncome,
  getUnassignedItems,
  isBalanceOnly,
} from "@/lib/budget-plan";
import { usePlanSort } from "@/lib/plan-sort";

export type PlanEntry =
  | { kind: "item"; id: string; item: BudgetLineItem }
  | { kind: "category"; id: string; category: BudgetCategory };

interface PlanOrder {
  isRanked: boolean;
  topLevel: BudgetCategory[];
  unassigned: BudgetLineItem[];
  /** A category's own items and its subcategories, in the order they're shown. */
  entriesOf: (categoryId: string) => PlanEntry[];
  /** 0–100, of income, or of everything planned while there's no income. */
  percentOf: (amount: number) => number;
  /** 0–1 of the bar column. Every bar on the page shares this scale. */
  barFor: (amount: number) => number;
}

const PlanOrderContext = createContext<PlanOrder | null>(null);
export const PlanOrderProvider = PlanOrderContext.Provider;

export function usePlanOrder(): PlanOrder {
  const context = useContext(PlanOrderContext);
  if (!context) throw new Error("usePlanOrder needs a PlanOrderProvider");
  return context;
}

/**
 * Orders the plan for display. While `isHeld`, amounts can change without
 * anything trading places, so a row never moves away from under a slider.
 */
export function usePlanOrderValue(plan: BudgetPlan, isHeld: boolean): PlanOrder {
  const isRanked = usePlanSort() === "largest";
  const [ranking, setRanking] = useState(plan);
  if (!isHeld && ranking !== plan) setRanking(plan);

  return useMemo(() => {
    const amounts = new Map(ranking.budgetItems.map((item) => [item.id, item.amount]));
    const ranked = new Set(ranking.categories.map((category) => category.id));
    const itemAmount = (item: BudgetLineItem) => amounts.get(item.id) ?? item.amount;
    const categoryAmount = (category: BudgetCategory) =>
      getSubtreeItemTotal(ranked.has(category.id) ? ranking : plan, category.id);
    const entryAmount = (entry: PlanEntry) =>
      entry.kind === "item" ? itemAmount(entry.item) : categoryAmount(entry.category);
    // Sorting is stable, so ties keep the person's own order.
    const rank = <T,>(list: T[], amountOf: (entry: T) => number) =>
      isRanked ? [...list].sort((a, b) => amountOf(b) - amountOf(a)) : list;

    const income = getTotalIncome(plan);
    const whole = income > 0 ? income : getTotalBudgeted(plan);
    const topLevel = getTopLevelCategories(plan);
    const showsTargets = areTargetsShown(plan);
    const longest = Math.max(
      ...topLevel.map((category) =>
        Math.max(
          getSubtreeItemTotal(plan, category.id),
          showsTargets ? (getEffectiveTarget(plan, category.id) / 100) * income : 0,
        ),
      ),
      ...getUnassignedItems(plan).map((item) => item.amount),
      1,
    );

    return {
      isRanked,
      topLevel: rank(topLevel, categoryAmount),
      unassigned: rank(getUnassignedItems(plan), itemAmount),
      entriesOf: (categoryId) =>
        rank<PlanEntry>(
          [
            ...getItemsForCategory(plan, categoryId)
              .filter((item) => !isBalanceOnly(item))
              .map((item) => ({ kind: "item", id: item.id, item }) as const),
            ...getChildCategories(plan, categoryId).map(
              (category) => ({ kind: "category", id: category.id, category }) as const,
            ),
          ],
          entryAmount,
        ),
      percentOf: (amount) => (whole > 0 ? (amount / whole) * 100 : 0),
      barFor: (amount) => amount / longest,
    };
  }, [plan, ranking, isRanked]);
}
