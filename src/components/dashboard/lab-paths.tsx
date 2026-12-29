"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { widthInEms } from "@/components/dashboard/lab-flow-inputs";
import { EASE_OUT } from "@/components/dashboard/lab-visuals";
import { DEFAULT_LOAN, describeInLeftover, getMonthsToSave, saveUpFor, summarizeLoan } from "@/lib/lab";
import { cn, formatWholeMoney } from "@/lib/utils";
import type { PurchaseScenario, ScenarioLoan } from "@/types/budget";

/** Both paths leave today, at the bottom centre, for the middle of their side.
 *  On a short window they run between the two instead, up to the edge of each. */
const ENDS = [25, 75];

function pointAt(end: number, t: number) {
  const points = [[50, 100], [50, 42], [end, 62], [end, 0]];
  const weights = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3];
  const along = (axis: number) => points.reduce((sum, point, index) => sum + point[axis] * weights[index], 0);
  return { left: `${along(0)}%`, top: `${along(1)}%` };
}

/** How long the chosen path takes to light up. */
const CHOSEN_SECONDS = 0.55;

/** Paying in full or over time, as two lives to choose between. */
export function PayPaths({
  draft,
  initialLoan,
  color,
  leftNow,
  thisMonth,
  onChoose,
}: {
  draft: PurchaseScenario;
  initialLoan?: ScenarioLoan;
  color: string;
  leftNow: number;
  thisMonth: string;
  onChoose: (draft: PurchaseScenario) => void;
}) {
  const reduceMotion = useReducedMotion();
  const fadeId = useId().replace(/\W/g, "");
  const [pointed, setPointed] = useState<number | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);

  const paths = useMemo(() => {
    const loan = draft.loan ?? {
      ...(initialLoan ?? DEFAULT_LOAN),
      downPayment: initialLoan ? Math.round(draft.price / 7) : 0,
    };
    const { payment, interest } = summarizeLoan(draft, loan);
    const inFull = { ...draft, loan: undefined, savingUp: undefined };
    const financed = { ...draft, loan, savingUp: undefined };
    return [
      {
        title: "Pay in full",
        figure: formatWholeMoney(draft.price),
        unit: "once",
        detail: "No interest",
        payments: 1,
        outcome: describeInLeftover(draft.price, leftNow),
        scenario: inFull,
      },
      {
        title: "Finance it",
        figure: formatWholeMoney(payment),
        unit: `a month for ${loan.months} months`,
        detail: `At ${loan.annualRate}% interest`,
        payments: Math.min(12, loan.months),
        outcome: interest > 0.5 ? `${formatWholeMoney(interest)} more than paying in full` : "Costs the same as paying in full",
        scenario: financed,
      },
    ];
  }, [draft, initialLoan, leftNow]);

  // Long enough to see the light travel up it
  useEffect(() => {
    if (chosen === null) return;
    const timer = window.setTimeout(() => onChoose(paths[chosen].scenario), reduceMotion ? 0 : CHOSEN_SECONDS * 1000);
    return () => window.clearTimeout(timer);
  }, [chosen, onChoose, paths, reduceMotion]);

  // Only worth offering when it's more than next month, and not a lifetime away
  const waitMonths = getMonthsToSave(draft.price, leftNow);
  const canWait = waitMonths !== null && waitMonths > 1 && waitMonths <= 60;
  const lit = chosen ?? pointed;
  const size = Math.max(...paths.map(({ figure }) => widthInEms(figure)));

  return (
    <>
    <div className="relative -mx-3 grid w-[calc(100%+1.5rem)] flex-1 grid-cols-2">
      <div aria-hidden="true" data-paths="" className="pointer-events-none absolute inset-x-0 bottom-6 top-[max(12.5rem,34%)] sm:top-[max(17.5rem,40%)] beside:inset-x-[17%] beside:top-[12%] squat:top-1">
        <motion.svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
          initial={reduceMotion ? false : { clipPath: "inset(100% 0% 0% 0%)" }}
          animate={{ clipPath: "inset(0% 0% 0% 0%)" }}
          transition={{ duration: 0.8, ease: EASE_OUT }}
        >
          <defs>
            <linearGradient id={fadeId} gradientUnits="userSpaceOnUse" x1="0" y1="100" x2="0" y2="0">
              <stop offset="0%" style={{ stopColor: color }} stopOpacity="0.9" />
              <stop offset="100%" style={{ stopColor: color }} stopOpacity="0" />
            </linearGradient>
          </defs>
          {ENDS.map((end, index) => {
            const d = `M50 100C50 42 ${end} 62 ${end} 0`;
            return (
              <g key={end} className="transition-opacity duration-300" opacity={lit === null || lit === index ? 1 : 0.25}>
                <path d={d} fill="none" stroke={`url(#${fadeId})`} strokeWidth={26} strokeLinecap="round" vectorEffect="non-scaling-stroke" className="transition-opacity duration-300" opacity={lit === index ? 0.4 : 0.14} />
                <path d={d} fill="none" stroke={`url(#${fadeId})`} strokeWidth={3} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                {chosen === index && !reduceMotion && (
                  <motion.path
                    d={d}
                    fill="none"
                    stroke={color}
                    strokeWidth={5}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                    initial={{ clipPath: "inset(100% -20% 0% -20%)" }}
                    animate={{ clipPath: "inset(0% -20% 0% -20%)" }}
                    transition={{ duration: CHOSEN_SECONDS, ease: EASE_OUT }}
                  />
                )}
              </g>
            );
          })}
        </motion.svg>
        {/* Each dot is a payment: one large, or many small */}
        {paths.map(({ payments }, index) =>
          Array.from({ length: payments }, (_, payment) => (
            <motion.span
              key={`${index}-${payment}`}
              className={cn(
                "absolute -ml-[0.5em] -mt-[0.5em] size-[1em] rounded-full border-2 border-background",
                index === 0 ? "text-[2.25rem] sm:text-[3rem]" : "text-[0.875rem] sm:text-[1.125rem]",
              )}
              style={{ ...pointAt(ENDS[index], index === 0 ? 0.5 : 0.3 + (payment / payments) * 0.68), background: color }}
              initial={reduceMotion ? false : { scale: 0 }}
              // The payments go by one after another
              animate={{
                scale: chosen === index && !reduceMotion ? [1, 1.5, 1] : 1,
                opacity: lit === null || lit === index ? 1 : 0.25,
              }}
              transition={{
                scale:
                  chosen === index
                    ? { duration: 0.24, delay: (payment / payments) * (CHOSEN_SECONDS - 0.24) }
                    : { type: "spring", stiffness: 420, damping: 22, delay: 0.3 + payment * 0.04 },
                opacity: { duration: 0.25 },
              }}
            />
          )),
        )}
        <span className="absolute -bottom-6 left-1/2 -translate-x-1/2 text-xs text-muted-foreground sm:text-sm">
          Today
        </span>
      </div>

      {paths.map(({ title, figure, unit, detail, outcome }, index) => (
        <button
          key={title}
          type="button"
          disabled={chosen !== null}
          onClick={() => setChosen(index)}
          // Moving, not just resting where the last button was
          onPointerMove={({ pointerType, movementX, movementY }) => {
            if (pointerType === "mouse" && (movementX || movementY)) setPointed(index);
          }}
          onPointerLeave={() => setPointed(null)}
          onFocus={(event) => event.currentTarget.matches(":focus-visible") && setPointed(index)}
          onBlur={() => setPointed(null)}
          className={cn(
            "relative flex min-w-0 touch-manipulation flex-col items-center rounded-3xl px-2 pt-2 text-center outline-none transition-opacity duration-300 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:pt-6 beside:justify-center beside:pb-6 beside:pt-0",
            index === 0 ? "beside:pr-[34%]" : "beside:pl-[34%]",
            lit !== null && lit !== index && "opacity-40",
          )}
        >
          <span className="text-base font-semibold sm:text-2xl squat:text-lg" style={{ color }}>
            {title}
          </span>
          <span
            className="display-number mt-3 whitespace-nowrap text-[length:min(calc(43vw/var(--ems)),7rem,14svh)] font-semibold sm:mt-5 beside:mt-2 beside:text-[length:min(calc(28vw/var(--ems)),7rem,14svh)] squat:mt-0"
            style={{ "--ems": size } as React.CSSProperties}
          >
            {figure}
          </span>
          <span className="mt-2 text-balance text-sm font-medium sm:text-xl beside:text-base squat:mt-0">{unit}</span>
          <span className="mt-1 text-balance text-xs text-muted-foreground sm:text-base beside:text-sm squat:mt-0">{detail}</span>
          <span className="mt-3 max-w-44 text-balance text-xs font-medium sm:mt-4 sm:max-w-none sm:text-base beside:mt-3 beside:text-sm squat:mt-1">{outcome}</span>
        </button>
      ))}
    </div>
      {canWait && (
        <button
          type="button"
          disabled={chosen !== null}
          onClick={() =>
            // Next to financing it, which the result can switch to
            onChoose(saveUpFor(paths[1].scenario, leftNow, thisMonth))
          }
          className="min-h-14 w-full max-w-md squat:min-h-11 squat:py-1 shrink-0 touch-manipulation rounded-full px-5 py-2 text-sm font-medium outline-none transition-transform duration-150 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring sm:text-base"
          style={{ background: `color-mix(in oklab, ${color} 16%, var(--card))` }}
        >
          Or save up for {waitMonths} months
          <span className="block text-xs text-muted-foreground sm:text-sm">
            Pay in full from what’s left over, no interest
          </span>
        </button>
      )}
    </>
  );
}
