"use client";

import { useState } from "react";
import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import { AllocationBar } from "@/components/dashboard/allocation-bar";
import { PlanGrid } from "@/components/dashboard/plan-grid";
import { PlanHero } from "@/components/dashboard/plan-hero";
import { Button } from "@/components/ui/button";
import { useBudget } from "@/lib/budget-context";
import { hasPlanData } from "@/lib/budget-plan";

interface PlanViewProps {
  heroRef: React.Ref<HTMLDivElement>;
  onEditTargets: () => void;
}

export function PlanView({ heroRef, onEditTargets }: PlanViewProps) {
  const { state } = useBudget();
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const goToCategory = (id: string) => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document
      .getElementById(`category-${id}`)
      ?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
  };

  return (
    <>
      <div ref={heroRef} className="pb-8">
        <PlanHero plan={state} />
        {hasPlanData(state) ? (
          <div className="mt-8">
            <AllocationBar
              plan={state}
              activeId={hoveredId}
              onHover={setHoveredId}
              onSelect={goToCategory}
            />
            <div className="mt-2 flex justify-end">
              <Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground" onClick={onEditTargets}>
                <SlidersHorizontal /> Targets
              </Button>
            </div>
          </div>
        ) : (
          <p className="mt-8 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
            Start with what comes in, then add what goes out. Type a name and an amount, press Enter,
            repeat. Prefer to be walked through it?{" "}
            <Link href="/onboarding" className="font-medium text-foreground underline underline-offset-4">
              Use guided setup
            </Link>
            .
          </p>
        )}
      </div>
      <PlanGrid highlightedId={hoveredId} />
    </>
  );
}
