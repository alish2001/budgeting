"use client";

import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import NumberFlow from "@number-flow/react";
import { EASE_OUT } from "@/components/dashboard/lab-visuals";
import { Reveal } from "@/components/dashboard/ledger-row";
import { Slider } from "@/components/ui/slider";
import { getCost, getMonthsToSave, getSmallestShare, getStart, monthName, monthsBetween, saveUpFor, summarizeLoan, type Voice, type Wait, VOICES } from "@/lib/lab";
import { cn, formatWholeMoney } from "@/lib/utils";
import type { PurchaseScenario } from "@/types/budget";

function countMonths(months: number): string {
  return `${months} ${months === 1 ? "month" : "months"}`;
}

/** Buying now next to saving up first: what each costs, and how long each takes. */
export function WaysToBuy({
  scenario,
  now,
  shortBy,
  leftNow,
  thisMonth,
  color,
  voice = "you",
  onChoose,
}: Wait & {
  scenario: PurchaseScenario;
  leftNow: number;
  thisMonth: string;
  color: string;
  voice?: Voice;
  onChoose: (scenario: PurchaseScenario) => void;
}) {
  const { loan } = now;
  const { have, would, theirs } = VOICES[voice];
  const isWaiting = scenario.savingUp !== undefined;
  // Kept while financing is chosen, to go back and forth between the two
  const [lastShare, setLastShare] = useState(scenario.savingUp?.share ?? 100);
  const share = scenario.savingUp?.share ?? lastShare;
  const later = isWaiting ? scenario : saveUpFor(now, leftNow, thisMonth, share);
  const waitMonths = Math.max(1, monthsBetween(thisMonth, later.startMonth));
  const setAside = (leftNow * share) / 100;
  const longer = waitMonths - (getMonthsToSave(now.price, leftNow) ?? waitMonths);

  const leaves = leftNow - (loan ? summarizeLoan(now, loan).payment : 0) - (now.monthlyCosts ?? 0);
  const start = getStart(now, thisMonth);
  const end = loan ? start + loan.months : start;
  const span = Math.max(end, waitMonths) + 1;

  return (
    <div role="radiogroup" aria-label="Ways to buy it" className="w-full space-y-2 text-left snug:space-y-1 squat:space-y-1">
      <Way
        title={loan ? "Finance it" : `Buy it in ${monthName(now.startMonth)}`}
        total={getCost(now).total}
        detail={
          loan
            ? `${theirs} in ${monthName(now.startMonth)}, then ${formatWholeMoney(Math.abs(leaves))} ${leaves < 0 ? "short" : "left over"} each month until it’s paid off`
            : shortBy > 0
              ? `${formatWholeMoney(shortBy)} more than ${would} have by then`
              : `From money ${have.replace(" ", " already ")}`
        }
        isBad={loan ? leaves < 0 : shortBy > 0}
        isAside={isWaiting}
        isChosen={!isWaiting}
        color={color}
        lane={<Lane from={start / span} to={end / span} color={color} />}
        onChoose={() => onChoose(now)}
      />
      <Way
        title={isWaiting ? "Save up for" : `Save up for ${countMonths(waitMonths)}`}
        label={isWaiting ? `Save up for ${countMonths(waitMonths)}, ${formatWholeMoney(now.price)}, ${theirs.toLowerCase()} in ${monthName(later.startMonth)}` : undefined}
        total={now.price}
        detail={
          isWaiting
            ? longer > 0
              ? `${countMonths(longer)} longer than putting it all in`
              : "The soonest you could, putting it all in"
            : `${theirs} in ${monthName(later.startMonth)}, with ${share === 100 ? "all" : `${formatWholeMoney(setAside)} of`} the ${formatWholeMoney(leftNow)} left over each month`
        }
        // What the slider is for, so it's the largest thing here
        figure={
          isWaiting && (
            <span className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="display-number text-4xl font-semibold sm:text-5xl snug:text-3xl squat:text-3xl">
                <NumberFlow value={waitMonths} suffix={waitMonths === 1 ? " month" : " months"} />
              </span>
              <span className="text-base font-medium sm:text-lg">{monthName(later.startMonth)}</span>
            </span>
          )
        }
        isChosen={isWaiting}
        color={color}
        lane={<Lane from={0} to={waitMonths / span} isSaving color={color} />}
        onChoose={() => onChoose(later)}
      >
        <AnimatePresence initial={false}>
          {isWaiting && (
            <Reveal key="share">
              <div className="px-4 pb-3 snug:pb-0 squat:pb-0">
                <p className="flex items-baseline justify-between gap-3 text-sm tabular-nums sm:text-base squat:text-xs">
                  <span>
                    <span className="font-medium">{formatWholeMoney(setAside)}</span> a month toward it
                  </span>
                  <span className="text-muted-foreground">
                    <span className="font-medium text-foreground">{formatWholeMoney(Math.round(leftNow) - Math.round(setAside))}</span> still {theirs.toLowerCase()}
                  </span>
                </p>
                <Slider
                  value={[share]}
                  min={getSmallestShare(now.price, leftNow)}
                  max={100}
                  step={5}
                  onValueChange={([next]) => {
                    setLastShare(next);
                    onChoose(saveUpFor(now, leftNow, thisMonth, next));
                  }}
                  aria-label="Percent of the leftover money to put toward it"
                  style={{ "--slider-color": color } as React.CSSProperties}
                />
              </div>
            </Reveal>
          )}
        </AnimatePresence>
      </Way>
    </div>
  );
}

function Way({
  title,
  label,
  figure,
  total,
  detail,
  isBad,
  isAside,
  isChosen,
  color,
  lane,
  onChoose,
  children,
}: {
  title: string;
  /** Read out instead of what's inside. */
  label?: string;
  figure?: React.ReactNode;
  total: number;
  detail: string;
  isBad?: boolean;
  /** Down to its name and cost where there is no room, while the other is adjusted. */
  isAside?: boolean;
  isChosen: boolean;
  color: string;
  lane: React.ReactNode;
  onChoose: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn("overflow-hidden rounded-2xl transition-opacity duration-200", !isChosen && "opacity-80 hover:opacity-100")}
      style={{ background: `color-mix(in oklab, ${color} ${isChosen ? 16 : 5}%, var(--card))` }}
    >
      <button
        type="button"
        role="radio"
        aria-checked={isChosen}
        aria-label={label}
        onClick={() => !isChosen && onChoose()}
        className="block w-full touch-manipulation rounded-2xl px-4 py-3 text-left snug:py-2 squat:py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex items-baseline justify-between gap-3">
          <span className="flex items-center gap-2 text-sm font-medium tabular-nums sm:text-base">
            <span
              aria-hidden="true"
              className="flex size-4 shrink-0 items-center justify-center rounded-full border-2"
              style={{ borderColor: isChosen ? color : "var(--muted-foreground)" }}
            >
              {isChosen && <span className="size-1.5 rounded-full" style={{ background: color }} />}
            </span>
            {title}
          </span>
          <span className="text-lg font-semibold tracking-tight tabular-nums sm:text-xl">
            {formatWholeMoney(total)}
          </span>
        </span>
        {figure}
        <span data-aside={isAside ? "" : undefined} className="block">
          {lane}
          <span className={cn("block text-xs sm:text-sm squat:text-xs", isBad ? "text-negative" : figure ? "font-medium" : "text-muted-foreground")}>
            {detail}
          </span>
        </span>
      </button>
      {children}
    </div>
  );
}

/** Time from today. Paying is solid, saving up is a dotted run to the day it's yours. */
function Lane({ from, to, isSaving, color }: { from: number; to: number; isSaving?: boolean; color: string }) {
  const reduceMotion = useReducedMotion();
  const owned = isSaving ? to : from;
  return (
    <span aria-hidden="true" className="relative my-2.5 block h-2 snug:my-1.5 squat:my-1.5 rounded-full bg-[var(--track)]">
      <motion.span
        className="absolute inset-y-0 rounded-full"
        style={{
          left: `${from * 100}%`,
          width: `${Math.max(0, to - from) * 100}%`,
          originX: 0,
          background: isSaving
            ? `repeating-linear-gradient(90deg, color-mix(in oklab, ${color} 55%, transparent) 0 4px, transparent 4px 8px)`
            : color,
        }}
        initial={reduceMotion ? false : { scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={{ duration: 0.7, ease: EASE_OUT }}
      />
      <span
        className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card"
        style={{ left: `${owned * 100}%`, background: color }}
      />
    </span>
  );
}
