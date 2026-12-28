"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check } from "lucide-react";
import { QuickEntry } from "@/components/dashboard/quick-entry";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useBudget } from "@/lib/budget-context";
import { getCategoriesInTreeOrder, getCategoryPathLabel } from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import { getIncomeColor, resolveCategoryColor } from "@/lib/design-language";
import { cn, formatMoney } from "@/lib/utils";

const INCOME = "income";

const keepInView = (chip: HTMLElement | null) =>
  chip?.scrollIntoView({ block: "nearest", inline: "nearest" });

interface AddDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Add several things in a row without leaving the keyboard. */
export function AddDialog({ open, onOpenChange }: AddDialogProps) {
  const { state, getTotalIncome, addIncomeItem, addBudgetItem } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [added, setAdded] = useState<{ id: number; text: string }[]>([]);

  const destinations = [
    { id: INCOME, label: "Income", color: getIncomeColor(designLanguage) },
    ...getCategoriesInTreeOrder(state).map(({ category }) => ({
      id: category.id,
      label: getCategoryPathLabel(state, category.id),
      color: resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage),
    })),
  ];
  const fallback = getTotalIncome() === 0 ? destinations[0] : destinations[1] ?? destinations[0];
  const destination = destinations.find((option) => option.id === chosenId) ?? fallback;

  const handleAdd = (label: string, amount: number) => {
    if (destination.id === INCOME) addIncomeItem(label, amount);
    else addBudgetItem(destination.id, label, amount);
    setAdded((current) =>
      [
        { id: Date.now(), text: `${label} ${formatMoney(amount)} to ${destination.label}` },
        ...current,
      ].slice(0, 3),
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setAdded([]);
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="grid-cols-[minmax(0,1fr)] data-[keyboard=open]:gap-3 data-[keyboard=open]:py-4 max-sm:bottom-0 max-sm:top-auto max-sm:max-w-full max-sm:translate-y-[calc(var(--covered-below,0px)*-1)] max-sm:transition-[translate] motion-reduce:transition-none max-sm:rounded-b-none max-sm:rounded-t-2xl max-sm:not-data-[keyboard=open]:pb-[max(1.5rem,env(safe-area-inset-bottom))] max-sm:data-[state=closed]:slide-out-to-bottom max-sm:data-[state=open]:slide-in-from-bottom"
      >
        <DialogHeader className="text-left">
          <DialogTitle>Add to {destination.label}</DialogTitle>
          <DialogDescription className="group-data-[keyboard=open]/dialog:sr-only">
            A name and a monthly amount. Sums work, and so does 1200/yr.
          </DialogDescription>
        </DialogHeader>
        <QuickEntry
          key={destination.id}
          autoFocus
          label={`Item and amount for ${destination.label}`}
          placeholder={destination.id === INCOME ? "Salary 5200" : "Groceries 550"}
          onAdd={handleAdd}
          className="[&>div]:h-12 [&>div]:bg-muted"
        />
        <div role="radiogroup" aria-label="Add to" className="-mx-6 flex gap-2 overflow-x-auto overscroll-contain px-6 py-0.5 [scrollbar-width:none] sm:mx-0 sm:max-h-40 sm:flex-wrap sm:overflow-y-auto sm:px-0.5">
          {destinations.map((option) => {
            const isActive = option.id === destination.id;
            return (
              <button
                key={option.id}
                ref={isActive ? keepInView : undefined}
                type="button"
                role="radio"
                aria-checked={isActive}
                onClick={() => setChosenId(option.id)}
                className={cn(
                  "flex h-9 max-w-full shrink-0 items-center gap-2 rounded-full border px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11",
                  isActive
                    ? "border-foreground font-medium"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: option.color }} />
                <span className="truncate">{option.label}</span>
              </button>
            );
          })}
        </div>
        <ul aria-live="polite" className="min-h-5 space-y-1 text-sm text-muted-foreground">
          <AnimatePresence initial={false}>
            {added.map((entry) => (
              <motion.li
                key={entry.id}
                layout
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="flex items-center gap-2"
              >
                <Check className="size-3.5 shrink-0 text-positive" aria-hidden="true" />
                <span className="truncate">Added {entry.text}</span>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </DialogContent>
    </Dialog>
  );
}
