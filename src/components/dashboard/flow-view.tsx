"use client";

import { useCallback, useMemo, useState } from "react";
import { FlowDiagram } from "@/components/dashboard/flow-diagram";
import { forgetPlace, LensExplorer, type Look } from "@/components/dashboard/lens-explorer";
import { BringPurchases, DescribeShops, useTaggedFile } from "@/components/dashboard/lens-tagging";
import { getPlanStats, PeriodSwitch, type HeroStat } from "@/components/dashboard/plan-hero";
import { RangePicker } from "@/components/dashboard/range-picker";
import { Segmented } from "@/components/dashboard/segmented";
import { Button } from "@/components/ui/button";
import { useRangeStatus } from "@/lib/account-read";
import { useBudget } from "@/lib/budget-context";
import { getSortedCategories, hasPlanData, isSavingsCategory } from "@/lib/budget-plan";
import { describeRange, isInRange, type DateRange } from "@/lib/date-range";
import { useDesignLanguage } from "@/lib/design-language-context";
import { resolveCategoryColor } from "@/lib/design-language";
import { useFlowSide, useHasPurchases } from "@/lib/flow-side";
import type { Lens } from "@/lib/lens";
import { createSampleLens } from "@/lib/lens-sample";
import { getMoneyIn } from "@/lib/money-in";
import { describePlanned } from "@/lib/plan-lens";
import { summarizePlan } from "@/lib/plan-summary";
import { usePurchases } from "@/lib/purchases";
import { hasTags } from "@/lib/spending-tags";
import { openFlow, setDashboardView, usePeriod, useRange } from "@/lib/url-state";
import { cn, formatPercent } from "@/lib/utils";

const NOTHING: Lens = { angles: [], merchants: [], purchases: [] };

/** Where money goes: what was planned, or what was really spent on any days. */
export function FlowView({ heroRef }: { heroRef: React.Ref<HTMLDivElement> }) {
  const { state, spending, updateSpending } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const side = useFlowSide();
  const period = usePeriod();
  const range = useRange();
  const status = useRangeStatus(range);
  const purchases = usePurchases();
  const hasPurchases = useHasPurchases();
  const [sample, setSample] = useState<Lens | null>(null);
  const [look, setLook] = useState<Look>("flow");
  const [isDescribing, setIsDescribing] = useState(false);
  const isPlanned = side === "planned";
  const isTagged = hasTags(spending.tags);

  // The days before stay in view until the new ones are here
  const [settled, setSettled] = useState<DateRange | null>(null);
  const isHere = status.is === "here" || sample !== null;
  if (isHere && settled?.code !== range.code) setSettled(range);
  const shownRange = isHere ? range : settled;

  const file = useTaggedFile({
    canPaste: !isPlanned && (isDescribing || !hasPurchases),
    onRead: useCallback(() => {
      forgetPlace();
      setSample(null);
      setIsDescribing(false);
    }, []),
  });

  const lens = useMemo(() => {
    if (isPlanned) return describePlanned(state, period === "year" ? 12 : 1);
    const all = sample ?? purchases ?? NOTHING;
    return shownRange ? { ...all, purchases: all.purchases.filter(({ date }) => isInRange(date, shownRange)) } : null;
  }, [isPlanned, state, period, sample, purchases, shownRange]);

  const actual = useMemo(() => {
    if (isPlanned || !shownRange || !lens) return null;
    const { income, saving } = sample ? { income: 0, saving: 0 } : getMoneyIn(state, spending, shownRange);
    const spent = lens.purchases.reduce((sum, { amount }) => sum + Math.round(amount * 100), 0) / 100;
    const leftover = income - spent - saving;
    const share = (value: number) => (income > 0 && value > 0 ? formatPercent((value / income) * 100) : undefined);
    const stats: HeroStat[] = [
      // Not every import has pay in it, and nothing at all isn't the same as unknown
      { label: "Coming in", value: income > 0 ? income : null },
      { label: "Saving", value: saving, hint: share(saving) },
      {
        label: income > 0 && leftover < 0 ? "Over by" : "Left over",
        value: income > 0 ? Math.abs(leftover) : null,
        tone: leftover > 0 ? "text-positive" : undefined,
        hint: share(Math.abs(leftover)),
      },
    ];
    const savings = getSortedCategories(state).find(({ id }) => isSavingsCategory(state, id));
    const savingTint = savings ? resolveCategoryColor(savings.colorToken, savings.sortOrder, designLanguage) : "var(--positive)";
    const unspent = [
      ...(saving > 0 ? [{ id: "saving", label: "Saving", total: saving, tint: savingTint }] : []),
      ...(leftover > 0 && income > 0 ? [{ id: "leftover", label: "Left over", total: leftover, tint: "var(--muted-foreground)" }] : []),
    ];
    return { stats, unspent };
  }, [isPlanned, shownRange, lens, sample, state, spending, designLanguage]);

  const showSample = () => {
    file.clear();
    forgetPlace();
    setSample(createSampleLens());
  };

  const isBringing = side === "actual" && !hasPurchases && !sample && isHere;
  const isOpen = lens !== null && (isPlanned ? hasPlanData(state) : side === "actual" && !isBringing && !isDescribing);
  const summary = summarizePlan(state, period);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <Segmented
          label="Show"
          value={side ?? "actual"}
          options={[
            { value: "planned", label: "Planned" },
            { value: "actual", label: "Actual" },
          ]}
          onChange={openFlow}
          className="max-sm:w-full"
        />
        {isPlanned ? <PeriodSwitch className="max-sm:w-full" /> : !isBringing && !isDescribing && <RangePicker className="max-sm:w-full" />}
      </div>

      {!isPlanned && status.is === "failed" && !sample && (
        <div role="alert" className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-border p-4 text-sm">
          Couldn’t load purchases for {describeRange(range)}.
          {status.retry && <Button variant="outline" size="sm" onClick={status.retry}>Try again</Button>}
        </div>
      )}
      {!isPlanned && isOpen && (file.error || file.message) && (
        <p role="status" className={cn("mb-4 text-sm", file.error ? "text-negative" : "text-muted-foreground")}>
          {file.error ?? file.message}
        </p>
      )}

      {isPlanned && !hasPlanData(state) && <EmptyView text="Add some income and spending to see where it goes." />}
      {isBringing && <BringPurchases file={file} onSample={showSample} />}
      {side === "actual" && isDescribing && <DescribeShops file={file} onBack={() => setIsDescribing(false)} />}
      {!isPlanned && lens === null && !isDescribing && status.is !== "failed" && <Placeholder />}

      {isOpen && (
        <div aria-busy={!isPlanned && !isHere} className={cn("transition-opacity duration-200", !isPlanned && !isHere && "opacity-50")}>
          <LensExplorer
            lens={lens}
            look={look}
            onLookChange={setLook}
            headline={isPlanned ? "You plan to spend" : "You spent"}
            stats={isPlanned ? getPlanStats(summary) : actual!.stats}
            unspent={actual?.unspent}
            plannedStreams={isPlanned ? <FlowDiagram plan={state} multiplier={period === "year" ? 12 : 1} /> : undefined}
            heroRef={isPlanned ? heroRef : undefined}
          />
        </div>
      )}

      {!isPlanned && isOpen && (
        <div className="mt-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs text-muted-foreground">
          <p className="max-w-prose">
            {sample
              ? "Made-up purchases, to show how it works."
              : isTagged
                ? "Your purchases from Transactions, described by an AI. Never part of a share link."
                : "Your purchases from Transactions, grouped by your categories. An AI can describe each shop in more detail."}
          </p>
          <div className="-mx-3 flex flex-wrap">
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground pointer-coarse:h-11"
              onClick={() => (sample ? setSample(null) : setIsDescribing(true))}
            >
              {sample ? "Use my own" : isTagged ? "Update tags…" : "Describe with AI…"}
            </Button>
            {!sample && isTagged && (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground pointer-coarse:h-11"
                onClick={() => {
                  file.clear();
                  updateSpending({ ...spending, tags: undefined }, "Removed the tags", { announce: true });
                }}
              >
                Remove tags
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Placeholder() {
  return (
    <div role="status">
      <span className="sr-only">Loading your purchases</span>
      <div aria-hidden="true" className="motion-safe:animate-pulse">
        <div className="h-5 w-20 rounded bg-muted" />
        <div className="mt-3 h-[clamp(3.5rem,15vw,6.5rem)] w-1/2 max-w-80 rounded-xl bg-muted" />
        <div className="mt-6 h-10 w-72 max-w-full rounded-full bg-muted" />
        <div className="mt-6 h-96 rounded-2xl bg-muted/60" />
      </div>
    </div>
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
