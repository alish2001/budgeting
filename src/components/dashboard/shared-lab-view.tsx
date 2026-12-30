"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { RotateCcw } from "lucide-react";
import { LabBoard, type Horizon } from "@/components/dashboard/lab-board";
import { Button } from "@/components/ui/button";
import { useBudget } from "@/lib/budget-context";
import { createId, getUnbudgetedAmount, hasPlanData } from "@/lib/budget-plan";
import { monthName, toMonthKey } from "@/lib/lab";
import { adoptScenario, decodeLabShare, nameAll } from "@/lib/lab-share";
import { dismissSharedCode, setDashboardView } from "@/lib/url-state";
import type { Scenario } from "@/types/budget";

/**
 * Someone else's Lab, to look around in. It all works, but on a copy: nothing
 * reaches the sender, or your own plan until you ask.
 */
export function SharedLabView({ code }: { code: string }) {
  const { state, saveScenario } = useBudget();
  const [shared] = useState(() => decodeLabShare(code));
  const [scenarios, setScenarios] = useState<Scenario[]>(shared?.scenarios ?? []);
  const [horizon, setHorizon] = useState<Horizon>("10");
  // Starts the board over, so an open editor doesn't outlive what it was editing
  const [round, setRound] = useState(0);
  const hasOwnPlan = hasPlanData(state);

  if (!shared) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-start justify-center gap-4 px-6">
        <h1 className="text-2xl font-semibold tracking-tight">This link is incomplete</h1>
        <p className="text-muted-foreground">
          Part of the simulation is missing, which usually means the link was cut off when it was
          sent. Ask for it again.
        </p>
        <Button onClick={dismissSharedCode}>
          {hasOwnPlan ? "Go to my plan" : "Make my own plan"}
        </Button>
      </main>
    );
  }

  const { basis } = shared;
  const hasChanged = scenarios !== shared.scenarios;

  const tryOnMine = () => {
    const thisMonth = toMonthKey(new Date());
    // One step, so one Undo takes them all back out
    const coalesceKey = `shared-lab:${createId()}`;
    for (const scenario of scenarios.filter(({ isOff }) => !isOff)) {
      saveScenario(adoptScenario(scenario, getUnbudgetedAmount(state), thisMonth), coalesceKey);
    }
    dismissSharedCode();
    // Without a plan there's nothing to try it on yet, so that comes first
    setDashboardView(hasOwnPlan ? "lab" : "plan");
  };

  return (
    <div className="min-h-dvh pb-32">
      <header className="sticky top-0 z-40 bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <span className="delight-serif-display text-lg font-semibold tracking-tight">Oversight</span>
          <Button variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={dismissSharedCode}>
            {hasOwnPlan ? "Back to my plan" : "Make my own"}
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-12">
        <div className="mb-8 sm:mb-10">
          <p className="text-sm text-muted-foreground">
            A simulation shared with you, from {monthName(basis.month)}
          </p>
          <h1 className="mt-1 text-balance text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">
            What if… {nameAll(shared.scenarios)}?
          </h1>
          <div className="mt-2 flex min-h-8 flex-wrap items-center gap-x-3 text-sm text-muted-foreground pointer-coarse:min-h-11">
            <p>Change anything you like. It’s only on your screen.</p>
            <AnimatePresence initial={false}>
              {hasChanged && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-ml-3 text-foreground sm:ml-0 pointer-coarse:h-11"
                    onClick={() => {
                      setScenarios(shared.scenarios);
                      setRound(round + 1);
                    }}
                  >
                    <RotateCcw /> Back to what they sent
                  </Button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
        <LabBoard
          key={round}
          basis={basis}
          scenarios={scenarios}
          voice="they"
          onSave={(next) =>
            setScenarios((current) =>
              current.map((scenario) => (scenario.id === next.id ? next : scenario)),
            )
          }
          onRemove={(id) => setScenarios((current) => current.filter((scenario) => scenario.id !== id))}
          horizon={horizon}
          onHorizonChange={setHorizon}
          note={
            basis.worth ? (
              <>
                An estimate, not advice. Amounts are in today’s dollars, with{" "}
                {basis.worth.projection.annualReturn}% returns, {basis.worth.projection.annualInflation}%
                inflation a year and no tax on them.
              </>
            ) : (
              "An estimate, not advice. They kept their net worth private, so this shows costs and what’s left each month."
            )
          }
        />
      </main>
      <motion.div
        initial={{ y: 96 }}
        animate={{ y: 0 }}
        transition={{ type: "spring", stiffness: 280, damping: 32, delay: 0.5 }}
        className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex w-full max-w-lg items-center justify-between gap-4 rounded-2xl border border-border bg-popover/95 p-3 pl-5 shadow-xl backdrop-blur-xl">
          <p className="text-sm">
            <span className="font-medium">What would it do to your plan?</span>{" "}
            <span className="text-muted-foreground max-sm:hidden">
              {hasOwnPlan ? "Adds it to your Lab." : "Add your numbers and it’s waiting in Lab."}
            </span>
          </p>
          <Button
            className="h-11 shrink-0"
            onClick={tryOnMine}
            disabled={!scenarios.some(({ isOff }) => !isOff)}
          >
            {hasOwnPlan ? "Try it on my plan" : "Try my numbers"}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}
