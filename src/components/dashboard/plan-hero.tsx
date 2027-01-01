"use client";

import type { BudgetPlan } from "@/types/budget";
import { Money } from "@/components/dashboard/money";
import { Segmented } from "@/components/dashboard/segmented";
import { summarizePlan, type PlanSummary } from "@/lib/plan-summary";
import { setPeriod, usePeriod } from "@/lib/url-state";
import { cn, formatPercent, formatWholeMoney } from "@/lib/utils";

export interface HeroStat {
  label: string;
  /** Null when there's no way to know. */
  value: number | null;
  tone?: string;
  hint?: string;
}

/** What a plan says beside its spending. */
export function getPlanStats({ income, takeHome, saving, leftover }: PlanSummary): HeroStat[] {
  const isOver = leftover < 0;
  const share = (value: number) => (income > 0 ? formatPercent((value / income) * 100) : undefined);
  return [
    { label: "Coming in", value: income, hint: takeHome < income ? `${formatWholeMoney(takeHome)} take-home` : undefined },
    { label: "Saving", value: saving, hint: share(saving) },
    {
      label: isOver ? "Over by" : "Left over",
      value: Math.abs(leftover),
      tone: isOver ? "text-negative" : "text-positive",
      hint: share(Math.abs(leftover)),
    },
  ];
}

export function PeriodSwitch({ size, className }: { size?: "sm"; className?: string }) {
  return (
    <Segmented
      size={size}
      className={className}
      label="Show amounts per"
      value={usePeriod()}
      onChange={setPeriod}
      options={[
        { value: "month", label: "a month" },
        { value: "year", label: "a year" },
      ]}
    />
  );
}

interface PlanHeroProps {
  plan: BudgetPlan;
  /** Who is speaking: your own plan, or one that was shared with you. */
  headline?: string;
}

/** The answer to "what do you spend a month?" */
export function PlanHero({ plan, headline = "You spend" }: PlanHeroProps) {
  const summary = summarizePlan(plan, usePeriod());
  return (
    <Hero
      headline={headline}
      control={<PeriodSwitch size="sm" />}
      value={summary.spending}
      stats={getPlanStats(summary)}
    />
  );
}

/** One figure, and the few that put it in place. */
export function Hero({ headline, control, value, stats }: {
  headline: string;
  control?: React.ReactNode;
  value: number;
  stats: HeroStat[];
}) {
  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
      <div data-tour="spending" className="w-fit max-w-full">
        <div className="flex items-center gap-3">
          <p className="truncate text-sm text-muted-foreground">{headline}</p>
          {control}
        </div>
        <Money
          whole
          value={value}
          className={cn("display-number block text-[clamp(3.5rem,15vw,6.5rem)] font-semibold", control && "mt-3")}
        />
      </div>

      <dl className="grid grid-cols-3 divide-x divide-border lg:pb-2">
        {stats.map((stat, index) => (
          <div key={index} className={cn("min-w-0 px-3 sm:px-6", index === 0 && "pl-0 sm:pl-0", index === 2 && "pr-0 sm:pr-0")}>
            <dt className="truncate text-xs text-muted-foreground sm:text-sm">{stat.label}</dt>
            <dd className={cn("mt-1 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl", stat.tone)}>
              {stat.value === null ? <span className="text-muted-foreground">–</span> : <Money whole value={stat.value} />}
            </dd>
            <dd className="mt-0.5 h-4 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
              {stat.hint}
              {index > 0 && stat.hint && <span className="max-[374px]:sr-only"> of income</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
