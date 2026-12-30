"use client";

import { AnimatePresence } from "framer-motion";
import { Landmark, Plus } from "lucide-react";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Reveal } from "@/components/dashboard/reveal";
import {
  COLUMNS_CLASS,
  Figures,
  GUTTER_CLASS,
  PlanSection,
} from "@/components/dashboard/plan-section";
import { useBudget } from "@/lib/budget-context";
import { describeDebt, getDebts, getTotalOwed } from "@/lib/debt";
import { cn, formatPercent, formatWholeMoney } from "@/lib/utils";

/** What's owed. The payments themselves sit in their categories. */
export function DebtSection() {
  const { state } = useBudget();
  const total = getTotalOwed(state);
  const { openDebt } = useDetailDialogs();
  const debts = getDebts(state);

  return (
    <PlanSection Icon={Landmark} id="debts" name="Debts" color="var(--negative)" total={total}>
      <div className="divide-y divide-border/60">
        <AnimatePresence initial={false}>
          {debts.map((item) => {
            const { text: outlook, isProblem } = describeDebt(item);
            return (
              <Reveal key={item.id}>
                <button
                  type="button"
                  data-row=""
                  data-debt={item.id}
                  onClick={() => openDebt(item.id)}
                  aria-label={`Edit debt ${item.label}: ${formatWholeMoney(item.debt.balance)} owed. ${outlook}`}
                  className={cn(
                    "min-h-13 w-full py-1.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    GUTTER_CLASS,
                    COLUMNS_CLASS,
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate">{item.label}</span>
                    <span
                      className={cn(
                        "block truncate text-xs",
                        isProblem ? "text-negative" : "text-muted-foreground",
                      )}
                    >
                      {outlook}
                    </span>
                  </span>
                  <Figures
                    bar={total > 0 ? item.debt.balance / total : 0}
                    color="var(--negative)"
                    percent={
                      total > 0 ? formatPercent((Math.max(item.debt.balance, 0) / total) * 100) : ""
                    }
                  >
                    {formatWholeMoney(item.debt.balance)}
                  </Figures>
                </button>
              </Reveal>
            );
          })}
        </AnimatePresence>
        <button
          type="button"
          onClick={() => openDebt()}
          className="flex h-11 w-full items-center gap-3 pl-[calc(var(--gutter)-1.75rem)] pr-2.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-12"
        >
          <Plus className="size-4" aria-hidden="true" />
          Add debt
        </button>
      </div>
    </PlanSection>
  );
}
