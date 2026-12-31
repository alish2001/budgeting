import { isSavingsCategory } from "@/lib/budget-plan";
import { isInRange, type DateRange } from "@/lib/date-range";
import { createResolver, NOT_SPENDING, type SpendingLog } from "@/lib/spending";
import { getDebtPayments, looksLikeMove } from "@/lib/transfers";
import type { BudgetPlan } from "@/types/budget";

/**
 * What came in and what went to savings on the days of a range, the way the plan counts them.
 * Moves between someone's own accounts are neither.
 */
export function getMoneyIn(plan: BudgetPlan, log: SpendingLog, range: DateRange): { income: number; saving: number } {
  const resolve = createResolver(plan, log);
  const payments = getDebtPayments(plan, log);
  let income = 0;
  let saving = 0;
  for (const { id, date, label, amount, target } of log.transactions) {
    if (!isInRange(date, range)) continue;
    const payment = payments.get(id);
    const cents = Math.round((payment?.amount ?? amount) * 100);
    const place = payment ?? resolve(target);
    // Pay is left out of spending by hand or by an import, the same as a card payment from before moves were known
    if (target === NOT_SPENDING) income += cents < 0 && !looksLikeMove(label) ? -cents : 0;
    else if (place && place !== NOT_SPENDING && isSavingsCategory(plan, place.categoryId)) saving += cents;
  }
  return { income: income / 100, saving: saving / 100 };
}
