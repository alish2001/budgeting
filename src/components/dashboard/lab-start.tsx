"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { getTintColor } from "@/components/dashboard/lab-visuals";
import { Money } from "@/components/dashboard/money";
import { getBend, SimulationField } from "@/components/dashboard/simulation-field";
import { getStartTint } from "@/lib/lab-colors";
import { useDesignLanguage } from "@/lib/design-language-context";
import { addMonths, createScenario, describeInLeftover, simulate, summarizeLoan, type SimulationInput } from "@/lib/lab";
import type { Scenario } from "@/types/budget";

interface Idea {
  /** Finishes "What if I bought…". */
  item: string;
  /** How it's paid for, when that isn't in full. */
  terms?: string;
  template?: "car" | "home";
  price?: number;
}

// Only for inspiration: none of it is filled in for you. Neighbours differ in
// size, so the paths always have somewhere to go.
const IDEAS: Idea[] = [
  { item: "a car?", terms: "$35,000 over 5 years", template: "car" },
  { item: "100 goats?", price: 30_000 },
  { item: "a home?", terms: "$700,000 over 25 years, 20% down", template: "home" },
  { item: "a mattress?", price: 4_500 },
  { item: "an island?", price: 1_200_000 },
  { item: "an e-bike?", price: 3_000 },
  { item: "a T. rex?", price: 8_000_000 },
  // Anything at all, so the paths go everywhere
  { item: "?????" },
];

const IDEA_SECONDS = 2.8;

function getExample({ template, price }: Idea, base: Parameters<typeof createScenario>[1]): Scenario {
  const scenario = createScenario(template ?? "purchase", base);
  return price !== undefined && scenario.kind !== "cash" ? { ...scenario, price } : scenario;
}

/** The letters of one idea bounce in as the last one's fly off. */
function Item({ text, color }: { text: string; color: string }) {
  const reduceMotion = useReducedMotion();
  if (reduceMotion) return <span style={{ color }}>{text}</span>;
  return (
    <AnimatePresence initial={false}>
      <motion.span
        key={text}
        // Its own colour, so the old letters leave in theirs
        style={{ color }}
        className="absolute left-0 top-0 whitespace-pre transition-colors duration-500"
        initial="below"
        animate="here"
        exit="above"
      >
        {Array.from(text, (letter, index) => (
          <motion.span
            key={index}
            className="inline-block origin-bottom"
            variants={{
              below: { y: "0.7em", rotate: index % 2 === 0 ? -14 : 14, scale: 0.4, opacity: 0 },
              here: {
                y: "0em",
                rotate: 0,
                scale: 1,
                opacity: 1,
                transition: {
                  type: "spring",
                  stiffness: 460,
                  damping: 17,
                  delay: 0.12 + index * 0.035,
                  opacity: { duration: 0.12, delay: 0.12 + index * 0.035 },
                },
              },
              above: {
                y: "-0.5em",
                rotate: index % 2 === 0 ? 10 : -10,
                scale: 0.7,
                opacity: 0,
                transition: { duration: 0.18, ease: "easeIn", delay: index * 0.014 },
              },
            }}
          >
            {letter}
          </motion.span>
        ))}
      </motion.span>
    </AnimatePresence>
  );
}

/** The first thing in Lab: ideas going by, each already running on your own plan. */
export function LabStart({
  assumptions,
  leftNow,
  income,
  rent,
  isPaused,
  onStart,
}: {
  assumptions: Omit<SimulationInput, "scenarios">;
  leftNow: number;
  income: number;
  rent: number;
  /** While something else has the screen. */
  isPaused: boolean;
  /** Asks what to buy, starting from the colour on show. */
  onStart: (origin: DOMRect, tint: number) => void;
}) {
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  const [index, setIndex] = useState(0);
  const { item, terms } = IDEAS[index];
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
        });
        const { months } = assumptions;
        const { values, baseline } = simulate({ ...assumptions, scenarios: [scenario] });
        const difference = values[months] - baseline[months];
        const loan = scenario.kind === "cash" ? undefined : scenario.loan;
        const price = scenario.kind === "cash" ? 0 : scenario.price;
        const cost = loan && scenario.kind !== "cash" ? summarizeLoan(scenario, loan).payment : price;
        return { cost, bend: getBend(difference, baseline[months] - baseline[0], 1, months) };
      }),
    [assumptions, income, rent],
  );

  const { cost } = previews[index];
  const { bend } = previews[isMystery ? wander % previews.length : index];

  return (
    <div
      className="lab-color flex min-h-[clamp(27rem,calc(100svh-11.5rem),52rem)] flex-col md:min-h-[clamp(32rem,calc(100svh-8.5rem),60rem)]"
      style={{ "--lab-color": color } as React.CSSProperties}
    >
      <div className="relative flex-1 pb-[clamp(2rem,14svh,12rem)]">
        <SimulationField
          bend={bend}
          certainty={isMystery ? 0 : settledIndex === index ? 0.75 : 0.2}
          color={color}
          className="absolute inset-y-0 left-1/2 h-full w-screen -translate-x-1/2 text-foreground"
        />
        <h2 aria-label="What if I bought…" className="display-number relative text-[clamp(3rem,min(15.5vw,13svh),9rem)] font-semibold md:text-[min(10.5vw,17svh,8.25rem)]">
          <span aria-hidden="true">
            What if I <br className="md:hidden" />
            bought
            <span className="relative block h-[1.15em]">
              <Item text={item} color={color} />
            </span>
          </span>
        </h2>
        <button
          type="button"
          aria-label="Next idea"
          onClick={showNext}
          className="absolute inset-0 touch-manipulation rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>

      <div className="relative grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end md:gap-6">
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
                {terms && <span className="text-lg font-medium text-muted-foreground sm:text-2xl">a month</span>}
              </>
            )}
          </p>
          <p className="mt-2 whitespace-nowrap text-[min(0.875rem,3.55vw)] text-muted-foreground sm:text-base">
            <span className="sr-only">What if I bought {isMystery ? "something else?" : item} </span>
            {isMystery
              ? "Name anything, and see where it takes you."
              : (terms ?? (describeInLeftover(cost, leftNow) || "Paid in full"))}
          </p>
        </div>
          <button
            type="button"
            onClick={(event) => onStart(event.currentTarget.getBoundingClientRect(), tint)}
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
