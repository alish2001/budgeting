"use client";

import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Reveal } from "@/components/dashboard/ledger-row";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { useBudget } from "@/lib/budget-context";
import {
  areTargetsShown,
  getCategoriesInTreeOrder,
  getTargetTotal,
  getTopLevelCategories,
} from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import { resolveCategoryColor } from "@/lib/design-language";
import { cn, formatWholeMoney } from "@/lib/utils";

interface TargetsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Sliders apply as you drag; there is nothing to save. */
export function TargetsDialog({ open, onOpenChange }: TargetsDialogProps) {
  const { state, setCategoryTargets, updateSettings, getTotalIncome } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const [dragCount, setDragCount] = useState(0);
  const rows = getCategoriesInTreeOrder(state);
  const isOn = areTargetsShown(state);
  const total = getTargetTotal(state);
  const income = getTotalIncome();

  const splitEvenly = () => {
    const topLevel = getTopLevelCategories(state);
    const base = Math.floor(100 / topLevel.length);
    const remainder = 100 - base * topLevel.length;
    setCategoryTargets({
      ...Object.fromEntries(rows.map(({ category }) => [category.id, 0])),
      ...Object.fromEntries(
        topLevel.map((category, index) => [category.id, base + (index < remainder ? 1 : 0)]),
      ),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Targets</DialogTitle>
          <DialogDescription>Optional. Set a share of income for each category and see how you compare.</DialogDescription>
        </DialogHeader>
        <button
          type="button"
          role="switch"
          aria-checked={isOn}
          onClick={() => updateSettings({ showTargets: !isOn })}
          className="-mx-2 flex min-h-11 items-center justify-between gap-4 rounded-lg px-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Use targets
          <span
            aria-hidden="true"
            className={cn(
              "flex h-6 w-10 rounded-full p-0.5 transition-colors duration-150",
              isOn ? "bg-foreground" : "bg-[var(--track)]",
            )}
          >
            <span
              className={cn(
                "size-5 rounded-full bg-background shadow-sm transition-transform duration-150",
                isOn && "translate-x-4",
              )}
            />
          </span>
        </button>
        <AnimatePresence initial={false}>
          {isOn && (
            <Reveal key="targets">
              <div className="space-y-3 px-1">
                {rows.map(({ category, depth }) => {
                  const color = resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage);
                  const value = category.targetPercentage;
                  return (
                    <div key={category.id} style={{ paddingLeft: depth * 18 }}>
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate font-medium">{category.name}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {income > 0 && `${formatWholeMoney((value / 100) * income)} `}
                          <span className="inline-block w-10 text-right font-semibold text-foreground">{value}%</span>
                        </span>
                      </div>
                      <Slider
                        value={[value]}
                        min={0}
                        max={100}
                        step={1}
                        aria-label={`${category.name} target percentage`}
                        onValueChange={([next]) =>
                          setCategoryTargets({ [category.id]: next }, `targets:${category.id}:${dragCount}`)
                        }
                        onValueCommit={() => setDragCount((count) => count + 1)}
                        style={{ "--slider-color": color } as React.CSSProperties}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-4">
                <p aria-live="polite" className={cn("text-sm tabular-nums", total === 100 ? "text-muted-foreground" : "text-negative")}>
                  {total === 100
                    ? "Adds up to 100%"
                    : total < 100
                      ? `${100 - total}% still to assign`
                      : `${total - 100}% too much`}
                </p>
                <Button variant="ghost" size="sm" onClick={splitEvenly} disabled={rows.length === 0}>
                  Split evenly
                </Button>
              </div>
            </Reveal>
          )}
        </AnimatePresence>
        <Button className="justify-self-end" size="sm" onClick={() => onOpenChange(false)}>Done</Button>
      </DialogContent>
    </Dialog>
  );
}
