"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Car, House, Repeat, ShoppingBag, TrendingDown } from "lucide-react";
import { EASE_OUT, getTintColor, Verdict } from "@/components/dashboard/lab-visuals";
import { Money } from "@/components/dashboard/money";
import { getBend, SimulationField } from "@/components/dashboard/simulation-field";
import { getStartTint } from "@/lib/lab-colors";
import { useDesignLanguage } from "@/lib/design-language-context";
import { addMonths, createScenario, simulate, type ScenarioTemplate, type SimulationInput } from "@/lib/lab";
import type { Scenario } from "@/types/budget";

interface Template {
  id: ScenarioTemplate;
  title: string;
  /** Finishes "What if I…", over two lines. */
  question: [string, string];
  /** What the preview assumes. */
  example: string;
  Icon: typeof Car;
}

export const TEMPLATES: Template[] = [
  { id: "car", title: "Buy a car", question: ["bought", "a car?"], example: "$35,000 financed", Icon: Car },
  { id: "home", title: "Buy a home", question: ["bought", "a home?"], example: "$700,000, 20% down", Icon: House },
  { id: "purchase", title: "Buy something", question: ["bought that", "mattress?"], example: "$4,500, paid in full", Icon: ShoppingBag },
  { id: "pay", title: "Change in pay", question: ["took a", "pay cut?"], example: "10% less each month", Icon: TrendingDown },
  { id: "monthly", title: "New monthly cost", question: ["moved some-", "where new?"], example: "$300 more a month", Icon: Repeat },
];

/** The two that start empty still need an amount to preview. */
function forPreview(scenario: Scenario, template: ScenarioTemplate): Scenario {
  if (template === "purchase" && scenario.kind === "purchase") return { ...scenario, price: 4_500 };
  if (template === "monthly" && scenario.kind === "cash") return { ...scenario, amount: -300 };
  return scenario;
}

/** The first thing in Lab: one idea at a time, already running on your own plan. */
export function LabStart({
  assumptions,
  planName,
  income,
  rent,
  onPick,
}: {
  assumptions: Omit<SimulationInput, "scenarios">;
  planName: string;
  income: number;
  rent: number;
  onPick: (template: ScenarioTemplate, origin: DOMRect) => void;
}) {
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [hasChosen, setHasChosen] = useState(false);
  const ideasRef = useRef<HTMLDivElement>(null);
  const color = getTintColor(getStartTint(index), designLanguage);

  // One pass through the ideas, then back to the first, where it rests.
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (reduceMotion || hasChosen || shown >= TEMPLATES.length) return;
    const timer = window.setTimeout(() => {
      setShown(shown + 1);
      setIndex((shown + 1) % TEMPLATES.length);
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [shown, hasChosen, reduceMotion]);

  // Keeps the current idea in view where the row scrolls sideways
  useEffect(() => {
    const row = ideasRef.current;
    const idea = row?.children[index] as HTMLElement | undefined;
    if (!row || !idea) return;
    row.scrollTo({
      left: idea.offsetLeft - (row.clientWidth - idea.offsetWidth) / 2,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [index, reduceMotion]);

  const previews = useMemo(
    () =>
      TEMPLATES.map(({ id }) => {
        const scenario = createScenario(id, {
          id,
          startMonth: addMonths(assumptions.thisMonth, 1),
          income,
          rent,
        });
        const { months } = assumptions;
        const { values, baseline } = simulate({ ...assumptions, scenarios: [forPreview(scenario, id)] });
        const difference = values[months] - baseline[months];
        return { difference, bend: getBend(difference, baseline[months] - baseline[0], 1, months) };
      }),
    [assumptions, income, rent],
  );

  const { id, question, example } = TEMPLATES[index];
  const { difference, bend } = previews[index];

  const choose = (next: number) => {
    setHasChosen(true);
    setIndex(next);
  };

  return (
    <div
      className="lab-color flex min-h-[clamp(27rem,calc(100svh-11.5rem),52rem)] flex-col md:min-h-[clamp(32rem,calc(100svh-8.5rem),60rem)]"
      style={{ "--lab-color": color } as React.CSSProperties}
    >
      <div className="relative flex-1 pb-[clamp(2rem,14svh,12rem)]">
        <SimulationField
          bend={bend}
          certainty={0.7}
          color={color}
          className="absolute inset-y-0 left-1/2 h-full w-screen -translate-x-1/2 text-foreground"
        />
        <h2 className="display-number relative text-[clamp(3rem,min(15.5vw,13svh),9rem)] font-semibold">
          <span className="sr-only">What if…</span>
          <span aria-hidden="true" className="block">What if I</span>
          <span aria-hidden="true" className="relative block h-[2.25em] text-[var(--lab-color)]">
            <AnimatePresence initial={false}>
              <motion.span
                key={index}
                className="absolute inset-x-0 top-0 whitespace-nowrap"
                initial={reduceMotion ? { opacity: 0 } : { y: "0.35em", opacity: 0 }}
                animate={{ y: "0em", opacity: 1 }}
                exit={reduceMotion ? { opacity: 0 } : { y: "-0.35em", opacity: 0, transition: { duration: 0.16 } }}
                transition={{ duration: 0.45, ease: EASE_OUT }}
              >
                {question[0]}
                <br />
                {question[1]}
              </motion.span>
            </AnimatePresence>
          </span>
        </h2>
      </div>

      <div className="relative grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end md:gap-6">
        <div>
          <p className="flex items-baseline gap-2">
            <Money
              whole
              value={Math.abs(difference)}
              className="display-number text-4xl font-semibold sm:text-5xl"
            />
            <Verdict difference={difference} className="text-lg sm:text-2xl" />
          </p>
          <p className="mt-2 text-sm text-muted-foreground sm:text-base">
            In {assumptions.months / 12} years, on {planName}. {example}.
          </p>
        </div>
        <div
          ref={ideasRef}
          role="group"
          aria-label="Ideas"
          className="relative col-span-full -mx-4 flex gap-6 overflow-x-auto px-4 [scrollbar-width:none] sm:-mx-6 sm:gap-8 sm:px-6 md:order-first [&::-webkit-scrollbar]:hidden"
        >
          {TEMPLATES.map(({ id, title }, idea) => (
            <button
              key={id}
              type="button"
              aria-pressed={idea === index}
              onClick={() => choose(idea)}
              className="relative h-11 shrink-0 touch-manipulation rounded text-base font-medium text-muted-foreground outline-none transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-foreground md:text-lg"
            >
              {title}
              {idea === index && (
                <motion.span
                  layoutId="lab-idea"
                  className="absolute inset-x-0 bottom-1.5 h-0.5 rounded-full"
                  style={{ background: "var(--lab-color)" }}
                  transition={{ type: "spring", stiffness: 420, damping: 36 }}
                />
              )}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={(event) => onPick(id, event.currentTarget.getBoundingClientRect())}
          data-lab-start=""
          className="group flex h-14 w-full shrink-0 touch-manipulation items-center justify-center gap-2 rounded-full bg-foreground px-8 text-base font-semibold text-background outline-none transition-transform duration-150 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background md:h-16 md:w-auto md:text-lg"
        >
          Simulate it
          <ArrowRight className="size-5 transition-transform duration-150 group-hover:translate-x-1" />
        </button>
      </div>
    </div>
  );
}
