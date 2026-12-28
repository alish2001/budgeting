"use client";

import { FlowDiagram } from "@/components/dashboard/flow-diagram";
import { PlanHero } from "@/components/dashboard/plan-hero";
import { Button } from "@/components/ui/button";
import { useBudget } from "@/lib/budget-context";
import { hasPlanData } from "@/lib/budget-plan";
import { setDashboardView, usePeriod } from "@/lib/url-state";

export function FlowView({ heroRef }: { heroRef: React.Ref<HTMLDivElement> }) {
  const { state } = useBudget();
  const period = usePeriod();

  return (
    <>
      <div ref={heroRef} className="pb-10">
        <PlanHero plan={state} />
      </div>
      {hasPlanData(state) ? (
        <FlowDiagram plan={state} multiplier={period === "year" ? 12 : 1} />
      ) : (
        <EmptyView text="Add some income and spending to see where it goes." />
      )}
    </>
  );
}

export function EmptyView({ text }: { text: string }) {
  const { openSamplePlan } = useBudget();
  return (
    <div className="hatched flex min-h-72 flex-col items-center justify-center gap-4 rounded-2xl border border-border p-6 text-center">
      <p className="rounded bg-background px-2 text-sm text-muted-foreground">{text}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={() => setDashboardView("plan")}>Go to your plan</Button>
        <Button variant="outline" onClick={openSamplePlan}>
          Try a sample plan
        </Button>
      </div>
    </div>
  );
}
