"use client";

import { AnimatePresence } from "framer-motion";
import { Plus } from "lucide-react";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Reveal } from "@/components/dashboard/ledger-row";
import { Money } from "@/components/dashboard/money";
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
    <section aria-label="Debts" className="flex min-w-0 flex-col bg-card p-4 sm:p-6">
      <header className="flex min-h-8 items-center gap-2 pb-4">
        <span className="size-2.5 shrink-0 rounded-full border-2 border-negative" aria-hidden="true" />
        <h2 className="flex-1 truncate text-base font-semibold">Debts</h2>
        <Money value={getTotalOwed(state)} className="text-xl font-semibold tabular-nums tracking-tight" />
      </header>
      <AnimatePresence initial={false}>
        {debts.map((item) => {
          const payoff = loanPayoff(toLoan(item));
          const hasPayment = item.amount > 0;
          const outlook = !hasPayment
            ? "Add what you pay to see when it’s gone"
            : payoff
              ? `Paid off ${formatMonth(payoff.months)}`
              : "Payment doesn’t cover the interest";
          return (
            <Reveal key={item.id}>
              <button
                type="button"
                data-row=""
                onClick={() => openDebt(item.id)}
                aria-label={`Edit debt ${item.label}: ${formatWholeMoney(item.debt.balance)} owed. ${outlook}`}
                className="flex min-h-13 w-full items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="min-w-0">
                  <span className="block truncate">{item.label}</span>
                  <span className={`block truncate text-xs ${payoff || !hasPayment ? "text-muted-foreground" : "text-negative"}`}>
                    {(hasPayment || item.debt.annualRate > 0) && `${item.debt.annualRate}% · `}
                    {outlook}
                  </span>
                </span>
                <span className="shrink-0 font-medium tabular-nums">{formatWholeMoney(item.debt.balance)}</span>
              </button>
            </Reveal>
          );
        })}
      </AnimatePresence>
      <button
        type="button"
        onClick={() => openDebt()}
        className="flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-12"
      >
        <Plus className="size-4" aria-hidden="true" />
        Add debt
      </button>
    </section>
  );
}
