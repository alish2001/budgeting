"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { ArrowRight, ChevronDown } from "lucide-react";
import { DissolveText } from "@/components/dashboard/dissolve-text";
import { LabKindMenu } from "@/components/dashboard/lab-kind-menu";
import { getTintColor } from "@/components/dashboard/lab-visuals";
import { Money } from "@/components/dashboard/money";
import { getBend, SimulationField } from "@/components/dashboard/simulation-field";
import { getStartTint } from "@/lib/lab-colors";
import { useDesignLanguage } from "@/lib/design-language-context";
import {
  addMonths,
  createScenario,
  describeInLeftover,
  getGrantOutcome,
  getPayChange,
  getSharesOutcome,
  isPurchase,
  simulate,
  summarizeLoan,
  type ScenarioTemplate,
  type SimulationInput,
} from "@/lib/lab";
import type { Salary } from "@/lib/pay";
import { cn } from "@/lib/utils";
import type { Scenario } from "@/types/budget";

interface Idea {
  /** Finishes "What if I bought…", or another verb's. */
  item: string;
  verb?: "got" | "sold";
  /** How it's paid for, when that isn't in full. */
  terms?: string;
  template?: "car" | "home" | "pay" | "shares" | "grant";
  price?: number;
}

// Only for inspiration: none of it is filled in for you. Neighbours differ in
// size, so the paths always have somewhere to go.
const IDEAS: Idea[] = [
  { item: "a car?", terms: "$35,000 over 5 years", template: "car" },
  { item: "100 goats?", price: 30_000 },
  { item: "a raise?", verb: "got", terms: "10% more, after tax", template: "pay" },
  { item: "a home?", terms: "$700,000 over 25 years, 20% down", template: "home" },
  { item: "a mattress?", price: 4_500 },
  { item: "my shares?", verb: "sold", terms: "1,000 of them at $50, after tax", template: "shares" },
  { item: "more stock?", verb: "got", terms: "After tax, as it vests over time", template: "grant" },
  { item: "an island?", price: 1_200_000 },
  { item: "an e-bike?", price: 3_000 },
  { item: "a T. rex?", price: 8_000_000 },
  // Anything at all, so the paths go everywhere
  { item: "?????" },
];

const IDEA_SECONDS = 3;

/** Either half of the button at the bottom. */
const START_BUTTON =
  "flex touch-manipulation items-center justify-center outline-none transition-colors duration-150 hover:bg-background/10 active:bg-background/20 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-background";

function getExample({ template, price }: Idea, base: Parameters<typeof createScenario>[1]): Scenario {
  const scenario = createScenario(template ?? "purchase", base);
  return price !== undefined && isPurchase(scenario) ? { ...scenario, price } : scenario;
}

/** What it takes, or for a raise or a sale, what it brings. */
function getFigure(scenario: Scenario): number {
  switch (scenario.kind) {
    case "cash":
      return Math.abs(scenario.amount);
    case "pay":
      return getPayChange(scenario).monthlyTakeHome;
    case "shares":
      return getSharesOutcome(scenario).after;
    case "grant":
      return getGrantOutcome(scenario).after;
    default:
      return scenario.loan ? summarizeLoan(scenario, scenario.loan).payment : scenario.price;
  }
}

/** The first thing in Lab: ideas going by, each already running on your own plan. */
export function LabStart({
  assumptions,
  leftNow,
  income,
  rent,
  salary,
  isPaused: isCovered,
  onStart,
}: {
  assumptions: Omit<SimulationInput, "scenarios">;
  leftNow: number;
  income: number;
  rent: number;
  salary: Salary;
  /** While something else has the screen. */
  isPaused: boolean;
  /** Asks about it from scratch, starting from the colour on show, if it's what is on show. */
  onStart: (template: ScenarioTemplate, origin: DOMRect, tint?: number) => void;
}) {
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  const buttonRef = useRef<HTMLDivElement>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const isPaused = isCovered || isMenuOpen;
  const [index, setIndex] = useState(0);
  const { item, terms, template, verb = "bought" } = IDEAS[index];
  const isMystery = item === "?????";

  // The paths scatter with each new idea, then close in on it
  const [settledIndex, setSettledIndex] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledIndex(index), 380);
    return () => window.clearTimeout(timer);
  }, [index]);

  // It could be anything, so it tries on every colour and every path
  const [wander, setWander] = useState(0);
  useEffect(() => {
    if (!isMystery || reduceMotion || isPaused) return;
    const timer = window.setInterval(() => setWander((current) => current + 1), 550);
    return () => window.clearInterval(timer);
  }, [isMystery, isPaused, reduceMotion]);
  const tint = getStartTint(isMystery ? wander : index);
  const color = getTintColor(tint, designLanguage);

  const showNext = () => setIndex((index + 1) % IDEAS.length);
  const isStill = Boolean(reduceMotion) || isPaused;
  useEffect(() => {
    if (isStill) return;
    const timer = window.setTimeout(() => setIndex((index + 1) % IDEAS.length), IDEA_SECONDS * 1000);
    return () => window.clearTimeout(timer);
  }, [index, isStill]);

  const previews = useMemo(
    () =>
      IDEAS.map((idea) => {
        const scenario = getExample(idea, {
          id: idea.item,
          startMonth: addMonths(assumptions.thisMonth, 1),
          income,
          rent,
          salary,
        });
        const { months } = assumptions;
        const { values, baseline } = simulate({ ...assumptions, scenarios: [scenario] });
        const difference = values[months] - baseline[months];
        const cost = getFigure(scenario);
        return { cost, bend: getBend(difference, baseline[months] - baseline[0], 1, months) };
      }),
    [assumptions, income, rent, salary],
  );

  const { cost } = previews[index];
  const { bend } = previews[isMystery ? wander % previews.length : index];

  const start = (kind: ScenarioTemplate, from?: number) => {
    if (buttonRef.current) onStart(kind, buttonRef.current.getBoundingClientRect(), from);
  };

  return (
    <div
      className="lab-color flex min-h-[clamp(20rem,calc(100svh-11.5rem),52rem)] flex-col md:min-h-[clamp(16rem,calc(100svh-8.5rem),60rem)]"
      style={{ "--lab-color": color } as React.CSSProperties}
    >
      <div className="relative flex-1 pb-[clamp(2rem,14svh,12rem)] snug:pb-[7svh] squat:pb-8">
        <SimulationField
          bend={bend}
          certainty={isMystery ? 0 : settledIndex === index ? 0.75 : 0.2}
          color={color}
          className="absolute inset-y-0 left-1/2 h-full w-screen -translate-x-1/2 text-foreground"
        />
        <h2 aria-label="What if I…" className="display-number relative text-[clamp(3rem,min(15.5vw,13svh),9rem)] font-semibold snug:text-[clamp(2.5rem,min(15.5vw,10svh),9rem)] md:text-[min(10.5vw,17svh,8.25rem)]">
          <span aria-hidden="true" className="block md:flex beside:flex">
            <span className="block whitespace-pre">What if I </span>
            <DissolveText text={verb} color="currentColor" className="h-[1.05em] md:h-0 beside:h-0" />
          </span>
          <DissolveText
            text={item}
            color={color}
            className={cn("h-[1.15em]", isMystery && "transition-colors duration-500")}
          />
        </h2>
        <button
          type="button"
          aria-label="Next idea"
          onClick={showNext}
          className="absolute inset-0 touch-manipulation rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>

      <div className="relative grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end md:gap-6 beside:grid-cols-[minmax(0,1fr)_auto] beside:items-end">
        <div>
          <p className="flex h-14 items-baseline gap-2 sm:h-[4.5rem]">
            {isMystery ? (
              <span className="display-number text-4xl font-semibold leading-[3.5rem]! sm:text-5xl sm:leading-[4.5rem]!">$?????</span>
            ) : (
              <>
                <Money
                  whole
                  value={cost}
                  className="display-number text-4xl font-semibold sm:text-5xl"
                />
                {(template === "car" || template === "home" || template === "pay") && <span className="text-lg font-medium text-muted-foreground sm:text-2xl">a month</span>}
              </>
            )}
          </p>
          <p className="mt-2 whitespace-nowrap text-[min(0.875rem,3.55vw)] text-muted-foreground sm:text-base">
            <span className="sr-only">What if I {verb} {isMystery ? "something else?" : item} </span>
            {isMystery
              ? "Name anything, and see where it takes you."
              : (terms ?? (describeInLeftover(cost, leftNow) || "Paid in full"))}
          </p>
        </div>
        <div
          ref={buttonRef}
          className="flex h-14 w-full shrink-0 overflow-hidden rounded-full bg-foreground text-background md:h-16 md:w-auto beside:w-auto"
        >
          <button
            type="button"
            onClick={() => start(verb === "bought" || !template ? "purchase" : template, tint)}
            data-lab-start=""
            className={cn(
              START_BUTTON,
              "group flex-1 gap-2 rounded-l-full pl-19 pr-5 text-base font-semibold md:pl-8 md:text-lg beside:pl-8",
            )}
          >
            Simulate it
            <ArrowRight className="size-5 transition-transform duration-150 group-hover:translate-x-1" />
          </button>
          <span aria-hidden="true" className="my-4 w-px shrink-0 bg-background/25" />
          <LabKindMenu align="end" onOpenChange={setIsMenuOpen} onPick={(kind) => start(kind)}>
            <button type="button" aria-label="Simulate something else" className={cn(START_BUTTON, "group w-14 shrink-0 rounded-r-full pr-1 md:w-16")}>
              <ChevronDown className="size-5 transition-transform duration-150 group-data-[state=open]:rotate-180" />
            </button>
          </LabKindMenu>
        </div>
      </div>
    </div>
  );
}
