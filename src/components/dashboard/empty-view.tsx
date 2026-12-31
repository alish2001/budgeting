"use client";

import { Button } from "@/components/ui/button";
import { useBudget } from "@/lib/budget-context";
import { setDashboardView } from "@/lib/url-state";

/** In place of a page that has nothing to show without a plan. */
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
