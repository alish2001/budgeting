"use client";

import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Pencil, Trash2 } from "lucide-react";
import { InlineField } from "@/components/dashboard/category-section";
import { Reveal } from "@/components/dashboard/ledger-row";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useBudget } from "@/lib/budget-context";
import { getSerializedPreview, hasPlanData } from "@/lib/budget-plan";
import { formatBudgetDate } from "@/lib/budget-storage";
import { formatWholeMoney } from "@/lib/utils";

interface PlansDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PlansDialog({ open, onOpenChange }: PlansDialogProps) {
  const {
    state,
    savedBudgets,
    loadSavedBudget,
    saveCurrentBudget,
    renameSavedBudget,
    deleteSavedBudget,
  } = useBudget();
  const [renamingId, setRenamingId] = useState<string | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto overscroll-contain">
        <DialogHeader>
          <DialogTitle>Saved plans</DialogTitle>
          <DialogDescription>
            Copies you can come back to. Opening one replaces what’s on screen.
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y divide-border">
          <AnimatePresence initial={false}>
            {savedBudgets.map((budget) => {
              const preview = getSerializedPreview(budget.data);
              return (
                <li key={budget.id}>
                  <Reveal>
                    <div className="flex items-center gap-1 py-3">
                      <div className="min-w-0 flex-1">
                        {renamingId === budget.id ? (
                          <InlineField
                            label="Saved plan name"
                            initialValue={budget.name}
                            className="w-full"
                            onCommit={(name) => renameSavedBudget(budget.id, name)}
                            onClose={() => setRenamingId(null)}
                          />
                        ) : (
                          <p className="truncate text-sm font-medium">{budget.name}</p>
                        )}
                        <p className="truncate text-xs text-muted-foreground">
                          {formatWholeMoney(preview.totalBudgeted)} of {formatWholeMoney(preview.totalIncome)}
                          {" · "}
                          {formatBudgetDate(budget.lastModifiedAt)}
                        </p>
                      </div>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="pointer-coarse:size-11"
                        onClick={() => setRenamingId(budget.id)}
                        aria-label={`Rename ${budget.name}`}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="hover:text-negative pointer-coarse:size-11"
                        onClick={() => deleteSavedBudget(budget.id)}
                        aria-label={`Delete ${budget.name}`}
                      >
                        <Trash2 />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="pointer-coarse:h-11"
                        onClick={() => {
                          loadSavedBudget(budget.id);
                          onOpenChange(false);
                        }}
                        aria-label={`Open ${budget.name}`}
                      >
                        Open
                      </Button>
                    </div>
                  </Reveal>
                </li>
              );
            })}
          </AnimatePresence>
        </ul>
        {savedBudgets.length === 0 && (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            Nothing saved yet. Save a copy before trying out a big change.
          </p>
        )}
        <Button onClick={() => saveCurrentBudget(state.name)} disabled={!hasPlanData(state)}>
          Save a copy of the current plan
        </Button>
      </DialogContent>
    </Dialog>
  );
}
