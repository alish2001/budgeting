"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Car, House, Repeat, ShoppingBag, TrendingDown } from "lucide-react";
import { getTintColor, Verdict } from "@/components/dashboard/lab-visuals";
import { Money } from "@/components/dashboard/money";
import { getBend, SimulationField } from "@/components/dashboard/simulation-field";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getStartTint } from "@/lib/lab-colors";
import { useDesignLanguage } from "@/lib/design-language-context";
import { addMonths, createScenario, simulate, type ScenarioTemplate, type SimulationInput } from "@/lib/lab";
import { formatWholeMoney } from "@/lib/utils";
import type { Scenario } from "@/types/budget";

export const TEMPLATES: { id: ScenarioTemplate; title: string; Icon: typeof Car }[] = [
  { id: "car", title: "Buy a car", Icon: Car },
  { id: "home", title: "Buy a home", Icon: House },
  { id: "purchase", title: "Buy something", Icon: ShoppingBag },
  { id: "pay", title: "Change in pay", Icon: TrendingDown },
  { id: "monthly", title: "New monthly cost", Icon: Repeat },
];

interface Idea {
  /** Finishes "What if I bought…". */
  item: string;
  template: "car" | "home" | "purchase";
  /** What the preview assumes. */
  example: string;
  /** For the ones without a template of their own. */
  suggestion?: Suggestion;
}

/** Offered as the answers, and taken if you go on without typing your own. */
export interface Suggestion {
  name: string;
  price: number;
}

function idea(item: string, name: string, price: number): Idea {
  return {
    item,
    template: "purchase",
    example: `${formatWholeMoney(price)} in full`,
    suggestion: { name, price },
  };
}

// Neighbours differ in size, so the paths always have somewhere to go
const IDEAS: Idea[] = [
  { item: "a car?", template: "car", example: "$35,000 financed" },
  idea("100 goats?", "100 goats", 30_000),
  { item: "a home?", template: "home", example: "$700,000, 20% down" },
  idea("a mattress?", "Mattress", 4_500),
  idea("an island?", "Island", 1_200_000),
  idea("an e-bike?", "E-bike", 3_000),
  idea("a T. rex?", "T. rex", 8_000_000),
  // Anything at all, so the paths go everywhere
  { item: "?????", template: "purchase", example: "" },
];

const IDEA_SECONDS = 2.8;

function forPreview(scenario: Scenario, { suggestion }: Idea): Scenario {
  return suggestion && scenario.kind !== "cash" ? { ...scenario, price: suggestion.price } : scenario;
}

type OnPick = (
  template: ScenarioTemplate,
  origin: DOMRect,
  idea?: { tint: number; suggestion?: Suggestion },
) => void;

/** Everything Lab can try, for when you know what you're after. */
export function TemplateMenu({
  children,
  onPick,
  onOpenChange,
}: {
  /** The button that opens it. The flow grows out of it. */
  children: React.ReactElement;
  onPick: OnPick;
  onOpenChange?: (isOpen: boolean) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    // Not modal, which would hold on to focus that the flow's first field needs
    <DropdownMenu modal={false} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild ref={triggerRef}>
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={(event) => event.preventDefault()}>
        {TEMPLATES.map(({ id, title, Icon }) => (
          <DropdownMenuItem
            key={id}
            onSelect={() => triggerRef.current && onPick(id, triggerRef.current.getBoundingClientRect())}
          >
            <Icon className="size-4" /> {title}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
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
  planName,
  income,
  rent,
  isPaused,
  onPick,
}: {
  assumptions: Omit<SimulationInput, "scenarios">;
  planName: string;
  income: number;
  rent: number;
  /** While something else has the screen. */
  isPaused: boolean;
  onPick: OnPick;
}) {
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [isHeld, setIsHeld] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const exampleId = useId();
  const { item, template, example, suggestion } = IDEAS[index];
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
  // Holds still while you're about to pick the one on show
  const isStill = Boolean(reduceMotion) || isPaused || isHeld || isMenuOpen;
  useEffect(() => {
    if (isStill) return;
    const timer = window.setTimeout(() => setIndex((index + 1) % IDEAS.length), IDEA_SECONDS * 1000);
    return () => window.clearTimeout(timer);
  }, [index, isStill]);

  const previews = useMemo(
    () =>
      IDEAS.map((idea) => {
        const scenario = createScenario(idea.template, {
          id: idea.template,
          startMonth: addMonths(assumptions.thisMonth, 1),
          income,
          rent,
        });
        const { months } = assumptions;
        const { values, baseline } = simulate({ ...assumptions, scenarios: [forPreview(scenario, idea)] });
        const difference = values[months] - baseline[months];
        return { difference, bend: getBend(difference, baseline[months] - baseline[0], 1, months) };
      }),
    [assumptions, income, rent],
  );

  const { difference } = previews[index];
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
                  value={Math.abs(difference)}
                  className="display-number text-4xl font-semibold sm:text-5xl"
                />
                <Verdict difference={difference} className="text-lg sm:text-2xl" />
              </>
            )}
          </p>
          <p id={exampleId} className="mt-2 whitespace-nowrap text-[min(0.875rem,3.55vw)] text-muted-foreground sm:text-base">
            <span className="sr-only">What if I bought {isMystery ? "something else?" : item} </span>
            {isMystery
              ? "Name anything, and see where it takes you."
              : `In ${assumptions.months / 12} years, on ${planName}. ${example}.`}
          </p>
        </div>
        <div className="flex flex-col items-center gap-1 md:flex-row-reverse md:gap-4">
          <button
            type="button"
            onClick={(event) =>
              onPick(template, event.currentTarget.getBoundingClientRect(), { tint, suggestion })
            }
            onPointerEnter={() => setIsHeld(true)}
            onPointerDown={() => setIsHeld(true)}
            onPointerLeave={() => setIsHeld(false)}
            onFocus={(event) => event.currentTarget.matches(":focus-visible") && setIsHeld(true)}
            onBlur={() => setIsHeld(false)}
            aria-describedby={exampleId}
            data-lab-start=""
            className="group flex h-14 w-full shrink-0 touch-manipulation items-center justify-center gap-2 rounded-full bg-foreground px-8 text-base font-semibold text-background outline-none transition-transform duration-150 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background md:h-16 md:w-auto md:text-lg"
          >
            Simulate it
            <ArrowRight className="size-5 transition-transform duration-150 group-hover:translate-x-1" />
          </button>
          <TemplateMenu onPick={onPick} onOpenChange={setIsMenuOpen}>
            <button
              type="button"
              className="h-11 touch-manipulation rounded-full px-4 text-sm font-medium text-muted-foreground outline-none transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:text-base"
            >
              Something else
            </button>
          </TemplateMenu>
        </div>
      </div>
    </div>
  );
}
