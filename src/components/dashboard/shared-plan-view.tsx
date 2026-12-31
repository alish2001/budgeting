"use client";

import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { AllocationBar } from "@/components/dashboard/allocation-bar";
import { FlowDiagram } from "@/components/dashboard/flow-diagram";
import { PlanHero } from "@/components/dashboard/plan-hero";
import { Button } from "@/components/ui/button";
import { useBudget } from "@/lib/budget-context";
import { hasPlanData, planFromSerialized } from "@/lib/budget-plan";
import { decodeBudget } from "@/lib/budget-serialization";
import { getChosenName } from "@/lib/budget-storage";
import { dismissSharedCode, usePeriod } from "@/lib/url-state";

/** What someone sees when they open a share link. Nothing changes until they ask. */
export function SharedPlanView({ code }: { code: string }) {
  const { state, importBudget, saveCurrentBudget } = useBudget();
  const period = usePeriod();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const shared = useMemo(() => {
    const data = decodeBudget(code);
    return data ? { data, plan: planFromSerialized(data) } : null;
  }, [code]);
  const hasOwnPlan = hasPlanData(state);

  const makeCopy = () => {
    if (!shared) return;
    // Keep whatever they were working on before it's replaced.
    if (hasOwnPlan) saveCurrentBudget(state.name);
    importBudget(shared.data);
    dismissSharedCode();
  };

  if (!shared) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-start justify-center gap-4 px-6">
        <h1 className="text-2xl font-semibold tracking-tight">This link is incomplete</h1>
        <p className="text-muted-foreground">
          Part of the plan is missing, which usually means the link was cut off when it was sent. Ask
          for it again, or have them send the code.
        </p>
        <Button onClick={dismissSharedCode}>
          {hasOwnPlan ? "Go to my plan" : "Make my own plan"}
        </Button>
      </main>
    );
  }

  const { plan } = shared;

  return (
    <div className="min-h-dvh pb-32">
      <header className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <span className="delight-serif-display text-lg font-semibold tracking-tight">Oversight</span>
        <Button variant="ghost" size="sm" onClick={dismissSharedCode}>
          {hasOwnPlan ? "Back to my plan" : "Make my own"}
        </Button>
      </header>
      <main className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-12">
        <h1 className="mb-6 truncate text-xl font-semibold tracking-tight">
          {getChosenName(plan.name) ?? "Shared plan"}
        </h1>
        <PlanHero plan={plan} headline="Spending" />
        <div className="mt-8">
          <AllocationBar plan={plan} activeId={hoveredId} onHover={setHoveredId} />
        </div>
        <div className="mt-12">
          <FlowDiagram plan={plan} multiplier={period === "year" ? 12 : 1} />
        </div>
      </main>
      <motion.div
        initial={{ y: 96 }}
        animate={{ y: 0 }}
        transition={{ type: "spring", stiffness: 280, damping: 32, delay: 0.5 }}
        className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex w-full max-w-lg items-center justify-between gap-4 rounded-2xl border border-border bg-popover/95 p-3 pl-5 shadow-xl backdrop-blur-xl">
          <p className="text-sm">
            <span className="font-medium">Try it with your numbers.</span>{" "}
            <span className="text-muted-foreground max-sm:hidden">
              {hasOwnPlan ? "Your current plan gets saved first." : "No account needed."}
            </span>
          </p>
          <Button className="h-11 shrink-0" onClick={makeCopy}>
            Make a copy
          </Button>
        </div>
      </motion.div>
    </div>
  );
}
