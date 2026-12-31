"use client";

import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { CalendarClock, Car, ChartLine, ChevronRight, House, Plus, Repeat, ShoppingBag, TrendingDown } from "lucide-react";
import { EmptyView } from "@/components/dashboard/empty-view";
import { focusRow, LabBoard, type Horizon } from "@/components/dashboard/lab-board";
import { NumberField } from "@/components/dashboard/lab-fields";
import type { Box, LabFlowProps } from "@/components/dashboard/lab-flow";
import { LabStart } from "@/components/dashboard/lab-start";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getTotalOwned } from "@/lib/assets";
import { endLab, useStage } from "@/lib/assistant/stage";
import { useBudget } from "@/lib/budget-context";
import { createId, getTotalIncome, hasPlanData, isSavingsCategory } from "@/lib/budget-plan";
import { getDebts } from "@/lib/debt";
import { addMonths, createBlankScenario, toMonthKey, type ScenarioTemplate } from "@/lib/lab";
import { avoidTints, getStartTint, tintOf } from "@/lib/lab-colors";
import { getLabOwn, getMainSalary, getScenarios } from "@/lib/lab-own";
import { getLabBasis, getProjection } from "@/lib/lab-share";
import { DEFAULT_ANNUAL_RETURN, getMonthlyContribution, MAX_ANNUAL_RATE } from "@/lib/projection";
import { setDashboardView } from "@/lib/url-state";
import { formatWholeMoney } from "@/lib/utils";
import type { Scenario } from "@/types/budget";

const TEMPLATES: { id: ScenarioTemplate; title: string; Icon: typeof Car }[] = [
  { id: "car", title: "Buy a car", Icon: Car },
  { id: "home", title: "Buy a home", Icon: House },
  { id: "purchase", title: "Buy something", Icon: ShoppingBag },
  { id: "pay", title: "Change in pay", Icon: TrendingDown },
  { id: "monthly", title: "New monthly cost", Icon: Repeat },
  { id: "shares", title: "Company stock", Icon: ChartLine },
  { id: "grant", title: "More stock that vests", Icon: CalendarClock },
];

const NO_SCENARIOS: Scenario[] = [];

type PendingFlow = Pick<LabFlowProps, "template" | "origin" | "takenTints" | "initial" | "playedFor">;

/** Scrolls so a new row can be seen, with as much of the result above it as fits. */
function bringIntoView(id: string): Box | null {
  const row = document.querySelector<HTMLElement>(`[data-scenario-card="${id}"]`);
  if (!row) return null;
  window.scrollTo({ top: 0, behavior: "instant" });
  // Leaves room for the bar at the bottom of a phone. The row may still be opening.
  const height = 76;
  const overlap = row.getBoundingClientRect().top + height + 104 - window.innerHeight;
  if (overlap > 0) window.scrollTo({ top: overlap, behavior: "instant" });
  const { top, left, right } = row.getBoundingClientRect();
  return { top, left, right, bottom: top + height };
}

/** Try a decision on the current plan before making it. */
export function LabView({
  heroRef,
  onShare,
}: {
  heroRef: React.Ref<HTMLDivElement>;
  onShare: () => void;
}) {
  const { state, saveScenario, removeScenario, updateSettings } = useBudget();
  const [horizon, setHorizon] = useState<Horizon>("10");
  const own = useMemo(() => getLabOwn(state), [state]);
  const [flow, setFlow] = useState<PendingFlow | null>(null);
  // Fetched once Lab is open, so it's ready by the first tap.
  const [Flow, setFlowComponent] = useState<React.ComponentType<LabFlowProps> | null>(null);
  useEffect(() => {
    let isCurrent = true;
    void import("@/components/dashboard/lab-flow").then(({ LabFlow }) => {
      if (isCurrent) setFlowComponent(() => LabFlow);
    });
    return () => {
      isCurrent = false;
    };
  }, []);

  // The assistant plays a decision through
  const request = useStage("lab");
  const [playedId, setPlayedId] = useState<number | null>(null);
  const isReady = Flow !== null;
  if (request && isReady && request.id !== playedId) {
    setPlayedId(request.id);
    const { template, scenario } = request;
    const { innerWidth, innerHeight } = window;
    const middle = { top: innerHeight * 0.45, bottom: innerHeight * 0.55, left: innerWidth * 0.4, right: innerWidth * 0.6 };
    const { id, startMonth, tint } = scenario;
    const blank = createBlankScenario(template, { id, startMonth, income: getTotalIncome(state), rent: 0, salary: getMainSalary(own, template) });
    setFlow({
      template,
      origin: middle,
      takenTints: (state.scenarios ?? []).map(tintOf),
      initial: { ...blank, tint, ...((blank.kind === "cash" || blank.kind === "shares") && { label: "" }) },
      playedFor: request,
    });
  }

  const saved = useMemo(() => (state.scenarios ? getScenarios(state) : NO_SCENARIOS), [state]);
  const thisMonth = toMonthKey(new Date());
  const hasAssets = (state.settings.assets?.length ?? 0) > 0;
  const annualReturn = state.settings.annualReturn ?? DEFAULT_ANNUAL_RETURN;
  const contribution = getMonthlyContribution(state);

  const hasDebts = getDebts(state).length > 0;
  const basis = useMemo(() => getLabBasis(state, thisMonth), [state, thisMonth]);
  const assumptions = useMemo(() => getProjection(basis, Number(horizon) * 12), [basis, horizon]);

  if (!hasPlanData(state)) {
    return <EmptyView text="Add some income and spending, then try decisions on them here." />;
  }

  const income = getTotalIncome(state);
  const rent =
    state.budgetItems.find(
      (item) => /\b(rent|mortgage)\b/i.test(item.label) && !isSavingsCategory(state, item.categoryId),
    )?.amount ?? 0;

  const add = (
    template: ScenarioTemplate,
    origin: Box,
    tint = getStartTint(TEMPLATES.findIndex(({ id }) => id === template)),
  ) => {
    const takenTints = saved.map(tintOf);
    const scenario = createBlankScenario(template, {
      id: createId(),
      startMonth: addMonths(thisMonth, 1),
      income,
      rent,
      salary: getMainSalary(own, template),
    });
    const initial = { ...scenario, tint: avoidTints(tint, takenTints) };
    // Now, while the tap still counts: a phone only opens its keyboard then
    flushSync(() => setFlow({ template, origin, takenTints, initial }));
  };

  const flowDialog = flow && Flow && (
    <Flow
      key={flow.initial.id}
      {...flow}
      assumptions={assumptions}
      income={income}
      rent={rent}
      leftNow={contribution.unplanned}
      own={own}
      onSave={(scenario) => {
        flushSync(() => saveScenario(scenario));
        return bringIntoView(scenario.id);
      }}
      onClosed={() => {
        setFlow(null);
        if (flow.playedFor) endLab();
      }}
      onReturnFocus={() => focusRow(flow.initial.id)}
    />
  );

  if (saved.length === 0) {
    return (
      // The flow sits in the same place in both, so it survives the first save
      <>
        {flowDialog}
        <div key="start" ref={heroRef}>
          <LabStart assumptions={assumptions} leftNow={contribution.unplanned} income={income} rent={rent} salary={getMainSalary(own)} isPaused={flow !== null} onStart={add} />
        </div>
      </>
    );
  }

  return (
    <>
      {flowDialog}
      <LabBoard
        basis={basis}
        own={own}
        scenarios={saved}
        onSave={saveScenario}
        onRemove={removeScenario}
        horizon={horizon}
        onHorizonChange={setHorizon}
        isCovered={flow !== null}
        heroRef={heroRef}
        onShare={onShare}
        renderAdd={(closeEditor) => (
          // Not modal, which would hold on to focus that the flow's first field needs
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                data-lab-add=""
                className="mt-2 -ml-1 text-muted-foreground hover:text-foreground pointer-coarse:h-11"
              >
                <Plus /> Try something else
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" onCloseAutoFocus={(event) => event.preventDefault()}>
              {TEMPLATES.map(({ id, title, Icon }) => (
                <DropdownMenuItem
                  key={id}
                  onSelect={() => {
                    const button = document.querySelector("[data-lab-add]");
                    if (!button) return;
                    closeEditor();
                    add(id, button.getBoundingClientRect());
                  }}
                >
                  <Icon className="size-4" /> {title}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        assumptionFields={
          <div className="grid grid-cols-2 gap-2 pt-4">
            {hasAssets ? (
              <button
                type="button"
                onClick={() => setDashboardView("future")}
                className="group/own min-w-0 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="mb-1 block truncate text-xs text-muted-foreground">What you own today</span>
                <span className="flex h-10 items-center justify-between gap-2 rounded-md border border-border px-3 text-base tabular-nums transition-colors group-hover/own:bg-muted/60 md:text-sm pointer-coarse:h-11">
                  <span className="truncate">{formatWholeMoney(getTotalOwned(state))}</span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </span>
              </button>
            ) : (
              <NumberField
                label={hasDebts ? "What you own today" : "Net worth today"}
                value={state.settings.currentNetWorth ?? 0}
                allowNegative
                onChange={(currentNetWorth) => updateSettings({ currentNetWorth }, "lab:net-worth")}
              />
            )}
            <NumberField
              label="Yearly return"
              unit="percent"
              value={annualReturn}
              onChange={(next) =>
                updateSettings({ annualReturn: Math.min(next, MAX_ANNUAL_RATE) }, "lab:return")
              }
            />
          </div>
        }
        note={
          <>
            An estimate, not advice. Your plan itself doesn’t change. Amounts are in today’s
            dollars, with steady returns, {basis.worth.projection.annualInflation}% inflation a year
            and no tax on them. Loan payments stay fixed, so inflation makes them lighter over time.
          </>
        }
      />
    </>
  );
}
