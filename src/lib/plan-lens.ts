import { getCategoryPath, isBalanceOnly, isSavingsCategory, isTransferCategory } from "@/lib/budget-plan";
import { UNSORTED, type Lens, type LensPurchase } from "@/lib/lens";
import type { BudgetPlan } from "@/types/budget";

/** The plan's own spending, in the shape purchases have, so the same pictures can show it. */
export function describePlanned(plan: BudgetPlan, multiplier: number): Lens {
  const lines = new Map<string, LensPurchase>();
  for (const item of plan.budgetItems) {
    if (item.amount <= 0 || isBalanceOnly(item) || isTransferCategory(plan, item.categoryId) || isSavingsCategory(plan, item.categoryId)) continue;
    const names = getCategoryPath(plan, item.categoryId ?? "").map(({ name }) => name);
    const path = names.length > 0 ? names : [UNSORTED];
    const key = JSON.stringify([path, item.label]);
    const known = lines.get(key);
    lines.set(key, {
      // Planned for every month, so no day in particular
      date: "",
      label: item.label,
      merchant: item.label,
      amount: (known?.amount ?? 0) + item.amount * multiplier,
      own: { path },
    });
  }
  return { angles: [], merchants: [], purchases: [...lines.values()] };
}
