"use client";

import type { BudgetPlan } from "@/types/budget";
import { Money } from "@/components/dashboard/money";
import { Segmented } from "@/components/dashboard/segmented";
import { summarizePlan } from "@/lib/plan-summary";
import { setPeriod, usePeriod } from "@/lib/url-state";
import { cn, formatPercent, formatWholeMoney } from "@/lib/utils";

interface PlanHeroProps {
  plan: BudgetPlan;
  /** Who is speaking: your own plan, or one that was shared with you. */
  headline?: string;
}

/** The answer to "what do you spend a month?" */
export function PlanHero({ plan, headline = "You spend" }: PlanHeroProps) {
  const period = usePeriod();
  const { income, takeHome, spending, saving, leftover } = summarizePlan(plan, period);
  const isOver = leftover < 0;

  const stats = [
    { label: "Coming in", value: income },
    { label: "Saving", value: saving },
    {
      label: isOver ? "Over by" : "Left over",
      value: Math.abs(leftover),
      tone: isOver ? "text-negative" : "text-positive",
    },
  ];

  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
      <div data-tour="spending" className="w-fit">
        <div className="flex items-center gap-3">
          <p className="text-sm text-muted-foreground">{headline}</p>
          <Segmented
            size="sm"
            label="Show amounts per"
            value={period}
            onChange={setPeriod}
            options={[
              { value: "month", label: "a month" },
              { value: "year", label: "a year" },
            ]}
          />
        </div>
        <Money
          whole
          value={spending}
          className="display-number mt-3 block text-[clamp(3.5rem,15vw,6.5rem)] font-semibold"
        />
      </div>

      <dl className="grid grid-cols-3 divide-x divide-border lg:pb-2">
        {stats.map((stat, index) => (
          <div key={index} className={cn("min-w-0 px-3 sm:px-6", index === 0 && "pl-0 sm:pl-0", index === 2 && "pr-0 sm:pr-0")}>
            <dt className="truncate text-xs text-muted-foreground sm:text-sm">{stat.label}</dt>
            <dd className={cn("mt-1 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl", stat.tone)}>
              <Money whole value={stat.value} />
            </dd>
            <dd className="mt-0.5 h-4 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
              {index === 0 && takeHome < income && `${formatWholeMoney(takeHome)} take-home`}
              {index > 0 && income > 0 && (
                <>
                  {formatPercent((stat.value / income) * 100)}
                  <span className="max-[374px]:sr-only"> of income</span>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
