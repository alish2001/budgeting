"use client";

import { useState } from "react";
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
  const { state, setCategoryTargets, getTotalIncome } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const [dragCount, setDragCount] = useState(0);
  const rows = getCategoriesInTreeOrder(state);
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
      <DialogContent className="max-h-[88dvh] overflow-y-auto overscroll-contain">
        <DialogHeader>
          <DialogTitle>Targets</DialogTitle>
          <DialogDescription>How you’d like income to be split.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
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
        <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
          <p aria-live="polite" className={cn("text-sm tabular-nums", total === 100 ? "text-muted-foreground" : "text-negative")}>
            {total === 100
              ? "Adds up to 100%"
              : total < 100
                ? `${100 - total}% still to assign`
                : `${total - 100}% too much`}
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={splitEvenly} disabled={rows.length === 0}>
              Split evenly
            </Button>
            <Button size="sm" onClick={() => onOpenChange(false)}>Done</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
