"use client";

import { useMemo, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { AllocationBar } from "@/components/dashboard/allocation-bar";
import { EditingProvider } from "@/components/dashboard/ledger-row";
import { PlanGrid } from "@/components/dashboard/plan-grid";
import { PlanHero } from "@/components/dashboard/plan-hero";
import { PlanOpening } from "@/components/dashboard/plan-opening";
import { PlanOrderProvider, usePlanOrderValue } from "@/components/dashboard/plan-order";
import { SpendingSoFar } from "@/components/dashboard/transactions-view";
import { Button } from "@/components/ui/button";
import { useBudget } from "@/lib/budget-context";
import { areTargetsShown, getTotalIncome, hasPlanData } from "@/lib/budget-plan";
import { setCollapsed } from "@/lib/collapsed-sections";

interface PlanViewProps {
  heroRef: React.Ref<HTMLDivElement>;
  onEditTargets: () => void;
  /** Left out while the tour is already running. */
  onStartTour?: () => void;
}

export function PlanView({ heroRef, onEditTargets, onStartTour }: PlanViewProps) {
  const { state, openSamplePlan } = useBudget();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = useMemo(() => ({ editingId, setEditingId }), [editingId]);
  const order = usePlanOrderValue(state, editingId !== null);

  // Without income there is no month to put into a sentence yet
  const hasIncome = getTotalIncome(state) > 0;

  const goToCategory = (id: string) => {
    setCollapsed([id], false);
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document
      .getElementById(`category-${id}`)
      ?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
  };

  return (
    <EditingProvider value={editing}>
      <PlanOrderProvider value={order}>
        <div ref={heroRef} className="pb-8">
          {hasIncome ? (
            <PlanOpening
              plan={state}
              order={order.topLevel}
              activeId={hoveredId}
              onHover={setHoveredId}
              onSelect={goToCategory}
            />
          ) : (
            <PlanHero plan={state} />
          )}
          {hasPlanData(state) ? (
            <div className="mt-8">
              {!hasIncome && (
                <AllocationBar
                  plan={state}
                  order={order.topLevel}
                  activeId={hoveredId}
                  onHover={setHoveredId}
                  onSelect={goToCategory}
                />
              )}
              {areTargetsShown(state) && (
                <div className="mt-2 flex justify-end">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-mr-2 text-muted-foreground"
                    onClick={onEditTargets}
                  >
                    <SlidersHorizontal /> Targets
                  </Button>
                </div>
              )}
              <SpendingSoFar />
            </div>
          ) : (
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4 rounded-xl border border-dashed border-border p-4 sm:p-5">
              <p className="min-w-60 flex-1 text-sm text-muted-foreground">
                Type a name and an amount below, press Enter, repeat. Or look around with made-up
                numbers first.
              </p>
              <div className="flex gap-2">
                <Button size="sm" className="pointer-coarse:h-11" onClick={openSamplePlan}>
                  Try a sample plan
                </Button>
                {onStartTour && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="pointer-coarse:h-11"
                    onClick={onStartTour}
                  >
                    Show me around
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
        <PlanGrid highlightedId={hoveredId} />
      </PlanOrderProvider>
    </EditingProvider>
  );
}
