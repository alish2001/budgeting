"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Banknote, Receipt } from "lucide-react";
import { IconTile } from "@/components/dashboard/category-icon";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import {
  RowEditor,
  describePay,
  moveRowFocus,
  useEditing,
} from "@/components/dashboard/ledger-row";
import { Reveal } from "@/components/dashboard/reveal";
import { Money } from "@/components/dashboard/money";
import { QuickEntry } from "@/components/dashboard/quick-entry";
import type { IncomeItem } from "@/types/budget";
import { useBudget } from "@/lib/budget-context";
import { getSortedIncomeItems } from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getIncomeColor } from "@/lib/design-language";
import { usePeriod } from "@/lib/url-state";
import { cn, formatMoney } from "@/lib/utils";

/**
 * What comes in, on one line. Most people have a source or two, so it gets a
 * strip above the spending instead of a list of its own.
 */
export function IncomeSection() {
  const { state, getTotalIncome, addIncomeItem } = useBudget();
  const { openPay } = useDetailDialogs();
  const { editingId } = useEditing();
  const { designLanguage } = useDesignLanguage();
  const multiplier = usePeriod() === "year" ? 12 : 1;
  const items = getSortedIncomeItems(state);
  const color = getIncomeColor(designLanguage);
  const edited = items.find((item) => item.id === editingId);

  return (
    <section
      aria-label="Income"
      id="income"
      className="rounded-2xl border border-border bg-card py-1 pl-(--gutter) pr-5"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
        <h2 className="relative flex min-h-11 items-center text-base font-semibold tracking-tight">
          <IconTile color={color} className="absolute -left-8">
            <Banknote />
          </IconTile>
          Income
        </h2>
        <Money
          value={getTotalIncome() * multiplier}
          className="flex min-h-11 items-center text-base font-semibold tabular-nums tracking-tight sm:order-last"
        />

        <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 max-sm:col-span-2 max-sm:-ml-5">
          <AnimatePresence initial={false} mode="popLayout">
            {items.map((item) => (
              <motion.div
                key={item.id}
                layout="position"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="min-w-0 max-w-full"
              >
                <IncomeChip
                  item={item}
                  color={color}
                  // Alone, its amount is the total at the end of the line.
                  showsAmount={items.length > 1}
                />
              </motion.div>
            ))}
          </AnimatePresence>
          <div className="flex min-w-72 flex-1 items-center gap-1 max-sm:basis-full">
            <QuickEntry
              isRow
              label="Add to Income"
              data-tour="income"
              className="min-w-0 flex-1 rounded-lg"
              placeholder={items.length === 0 ? "Try “Salary 5200”" : "Add…"}
              onAdd={addIncomeItem}
            />
            <button
              type="button"
              aria-label="Add a salary before tax"
              onClick={() => openPay()}
              className="flex h-10 shrink-0 items-center gap-2 rounded-lg px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-12"
            >
              <Receipt className="size-4" aria-hidden="true" />
              Salary before tax
            </button>
          </div>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {edited && (
          <Reveal key={edited.id}>
            <div className="-ml-7 max-w-2xl">
              <RowEditor item={edited} color={color} />
            </div>
          </Reveal>
        )}
      </AnimatePresence>
      {items.length === 0 && (
        <p className="pb-1 text-xs text-muted-foreground">
          Type take-home pay, after tax. Amounts are monthly; add /yr, /wk or biweekly to convert.
        </p>
      )}
    </section>
  );
}

function IncomeChip({
  item,
  color,
  showsAmount,
}: {
  item: IncomeItem;
  color: string;
  showsAmount: boolean;
}) {
  const { editingId, setEditingId } = useEditing();
  const { removeIncomeItem } = useBudget();
  const { openPay } = useDetailDialogs();
  const period = usePeriod();
  const multiplier = period === "year" ? 12 : 1;
  const shown = item.amount * multiplier;
  const isEditing = editingId === item.id;

  return (
    <button
      type="button"
      data-row=""
      data-row-id={item.id}
      // A salary is worked out, so it opens as a form.
      onClick={() => (item.pay ? openPay(item.id) : setEditingId(item.id))}
      onKeyDown={(event) => {
        if (event.key === "Backspace" || event.key === "Delete") {
          event.preventDefault();
          moveRowFocus(event.currentTarget, 1);
          removeIncomeItem(item.id);
        }
      }}
      aria-label={`Edit ${item.label}: ${formatMoney(shown)} a ${period}`}
      style={{ background: `color-mix(in oklab, ${color} ${isEditing ? 26 : 13}%, transparent)` }}
      className="flex min-h-8 max-w-full items-center gap-2 rounded-lg px-3 py-1 text-left text-sm outline-none transition-[filter] hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
    >
      <span className="min-w-0">
        <span className="block truncate">{item.label}</span>
        {item.pay && (
          <span className="block truncate text-xs text-muted-foreground">
            {describePay(item.pay, multiplier)}
          </span>
        )}
      </span>
      <span className={cn("shrink-0 font-medium tabular-nums", !showsAmount && "sr-only")}>
        {formatMoney(shown)}
      </span>
    </button>
  );
}
