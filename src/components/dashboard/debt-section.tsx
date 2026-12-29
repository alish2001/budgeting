"use client";

import { AnimatePresence } from "framer-motion";
import { Plus } from "lucide-react";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Reveal } from "@/components/dashboard/reveal";
import { PlanSection, ROWS_CLASS } from "@/components/dashboard/plan-section";
import { useBudget } from "@/lib/budget-context";
import { getDebts, getTotalOwed, toLoan } from "@/lib/debt";
import { loanPayoff } from "@/lib/loan";
import { formatMonth, formatWholeMoney } from "@/lib/utils";

/** What's owed. The payments themselves sit in their categories. */
export function DebtSection() {
  const { state } = useBudget();
  const { openDebt } = useDetailDialogs();
  const debts = getDebts(state);

  return (
    <PlanSection
      isOutlined
      id="debts"
      name="Debts"
      color="var(--negative)"
      total={getTotalOwed(state)}
    >
      <div className={ROWS_CLASS}>
        <AnimatePresence initial={false}>
          {debts.map((item) => {
            const payoff = loanPayoff(toLoan(item));
            const outlook = payoff
              ? `Paid off ${formatMonth(payoff.months)}`
              : "Payment doesn’t cover the interest";
            return (
              <Reveal key={item.id}>
                <button
                  type="button"
                  data-row=""
                  onClick={() => openDebt(item.id)}
                  aria-label={`Edit debt ${item.label}: ${formatWholeMoney(item.debt.balance)} owed. ${outlook}`}
                  className="relative flex min-h-14 w-full items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="min-w-0">
                    <span className="block truncate">{item.label}</span>
                    <span
                      className={`block truncate text-xs ${payoff ? "text-muted-foreground" : "text-negative"}`}
                    >
                      {item.debt.annualRate}% · {outlook}
                    </span>
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">
                    {formatWholeMoney(item.debt.balance)}
                  </span>
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-2.5 bottom-0 h-px bg-border"
                  />
                </button>
              </Reveal>
            );
          })}
        </AnimatePresence>
        <button
          type="button"
          onClick={() => openDebt()}
          className="flex h-11 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-12"
        >
          <Plus className="size-4" aria-hidden="true" />
          Add debt
        </button>
      </div>
    </PlanSection>
  );
}
