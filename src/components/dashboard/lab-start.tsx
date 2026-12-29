"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Car, House, Repeat, ShoppingBag, TrendingDown } from "lucide-react";
import {
  EASE_OUT,
  getScenarioColor,
  ScenarioIcon,
  Sparkline,
} from "@/components/dashboard/lab-visuals";
import { useDesignLanguage } from "@/lib/design-language-context";
import { addMonths, createScenario, simulate, type ScenarioTemplate, type SimulationInput } from "@/lib/lab";
import { cn, formatCompactMoney } from "@/lib/utils";
import type { Scenario } from "@/types/budget";

interface Template {
  id: ScenarioTemplate;
  title: string;
  /** Finishes "What if I…" */
  question: string;
  /** What the preview on the card assumes. */
  example: string;
  Icon: typeof Car;
}

export const TEMPLATES: Template[] = [
  { id: "purchase", title: "Buy something", question: "bought that mattress?", example: "A $4,500 mattress", Icon: ShoppingBag },
  { id: "car", title: "Buy a car", question: "bought a car?", example: "$35,000, financed", Icon: Car },
  { id: "home", title: "Buy a home", question: "bought a home?", example: "$700,000, 20% down", Icon: House },
  { id: "pay", title: "Change in pay", question: "took a pay cut?", example: "10% less", Icon: TrendingDown },
  { id: "monthly", title: "New monthly cost", question: "moved somewhere new?", example: "$300 more a month", Icon: Repeat },
];

/** The two that start empty still need an amount to preview. */
function forPreview(scenario: Scenario, template: ScenarioTemplate): Scenario {
  if (template === "purchase" && scenario.kind === "purchase") return { ...scenario, price: 4_500 };
  if (template === "monthly" && scenario.kind === "cash") return { ...scenario, amount: -300 };
  return scenario;
}

/** The first thing in Lab: every idea already worked out on your own plan. */
export function LabStart({
  assumptions,
  income,
  rent,
  onPick,
}: {
  assumptions: Omit<SimulationInput, "scenarios">;
  income: number;
  rent: number;
  onPick: (template: ScenarioTemplate, origin: DOMRect) => void;
}) {
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  const [asked, setAsked] = useState(0);
  const [isPointing, setIsPointing] = useState(false);

  // One pass through the ideas, under five seconds, then it rests.
  useEffect(() => {
    if (reduceMotion || isPointing || asked >= TEMPLATES.length - 1) return;
    const timer = window.setTimeout(() => setAsked((index) => index + 1), 1100);
    return () => window.clearTimeout(timer);
  }, [asked, isPointing, reduceMotion]);

  const previews = useMemo(
    () =>
      TEMPLATES.map(({ id }) => {
        const scenario = createScenario(id, {
          id,
          startMonth: addMonths(assumptions.thisMonth, 1),
          income,
          rent,
        });
        const { values, baseline } = simulate({ ...assumptions, scenarios: [forPreview(scenario, id)] });
        return { values, baseline, difference: values[assumptions.months] - baseline[assumptions.months] };
      }),
    [assumptions, income, rent],
  );

  const point = (index: number) => {
    setIsPointing(true);
    setAsked(index);
  };

  return (
    <div>
      <h2 className="display-number text-[clamp(2.5rem,11vw,5.5rem)] font-semibold">
        <span className="sr-only">What if…</span>
        <span aria-hidden="true" className="block">What if I</span>
        <span aria-hidden="true" className="relative -mb-[0.2em] block h-[1.35em] overflow-hidden pt-[0.12em]">
          <AnimatePresence initial={false}>
            <motion.span
              key={asked}
              className="absolute inset-x-0 whitespace-nowrap text-[0.82em]"
              style={{ color: getScenarioColor(asked, designLanguage) }}
              initial={reduceMotion ? { opacity: 0 } : { y: "85%", opacity: 0 }}
              animate={{ y: "0%", opacity: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { y: "-85%", opacity: 0 }}
              transition={{ duration: 0.38, ease: EASE_OUT }}
            >
              {TEMPLATES[asked].question}
            </motion.span>
          </AnimatePresence>
        </span>
      </h2>
      <p className="mt-4 max-w-prose text-muted-foreground">
        Try it on your plan before you do it. Here’s where each would leave you in{" "}
        {assumptions.months / 12} years.
      </p>
      <ul className="mt-8 grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-6">
        {TEMPLATES.map(({ id, title, example, Icon }, index) => {
          const { values, baseline, difference } = previews[index];
          const isAhead = Math.round(difference) >= 0;
          return (
            <motion.li
              key={id}
              className={cn(
                "min-w-0",
                index === 0 && "col-span-2",
                index > 0 && index < 3 && "lg:col-span-2",
                index >= 3 && "lg:col-span-3",
              )}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: EASE_OUT, delay: 0.05 * index }}
            >
              <motion.button
                type="button"
                data-lab-start={id}
                onClick={(event) => onPick(id, event.currentTarget.getBoundingClientRect())}
                onHoverStart={() => point(index)}
                onFocus={(event) => event.currentTarget.matches(":focus-visible") && point(index)}
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.98 }}
                transition={{ type: "spring", stiffness: 420, damping: 28 }}
                className="group/tile relative flex h-full w-full flex-col overflow-hidden rounded-2xl border border-border bg-card p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/tile:opacity-100 group-focus-visible/tile:opacity-100"
                  style={{
                    background: `radial-gradient(120% 90% at 0% 0%, color-mix(in oklab, ${getScenarioColor(index, designLanguage)} 14%, transparent), transparent 70%)`,
                  }}
                />
                <span className="relative flex w-full items-center gap-3 max-sm:flex-col max-sm:items-start max-sm:gap-2.5">
                  <ScenarioIcon Icon={Icon} color={getScenarioColor(index, designLanguage)} />
                  <span className="min-w-0 max-w-full">
                    <span className="block text-sm font-medium">{title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{example}</span>
                  </span>
                </span>
                <motion.span
                  aria-hidden="true"
                  className="relative mt-3 block"
                  initial={reduceMotion ? false : { clipPath: "inset(-4px 100% -4px 0px)" }}
                  animate={{ clipPath: "inset(-4px 0% -4px 0px)" }}
                  transition={{ duration: 0.9, ease: EASE_OUT, delay: 0.2 + 0.08 * index }}
                >
                  <Sparkline values={values} baseline={baseline} className="h-12 w-full overflow-visible" />
                </motion.span>
                <span className="relative mt-2.5 text-sm font-medium tabular-nums">
                  {formatCompactMoney(Math.abs(difference))}{" "}
                  <span className={isAhead ? "text-positive" : "text-negative"}>
                    {isAhead ? "ahead" : "behind"}
                  </span>
                </span>
              </motion.button>
            </motion.li>
          );
        })}
      </ul>
    </div>
  );
}
