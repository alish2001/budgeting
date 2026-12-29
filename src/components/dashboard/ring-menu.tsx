"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { X } from "lucide-react";
import { RingCanvas } from "@/components/dashboard/ring-canvas";
import { getNetWorthOutlook } from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { getTotalIncome, hasPlanData } from "@/lib/budget-plan";
import { useDesignLanguage } from "@/lib/design-language-context";
import { summarizePlan } from "@/lib/plan-summary";
import { projectNetWorth } from "@/lib/projection";
import { getLogoShape, getLogoState, getViewShape } from "@/lib/ring-shapes";
import { openTransactions, setDashboardView, useDashboardView, type DashboardView } from "@/lib/url-state";
import { cn, formatWholeMoney } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;
/** Long enough to see the ring become where you're going. */
const LEAVE_AFTER = 260;
const COLORS: Partial<Record<DashboardView, string>> = { future: "var(--positive)", lab: "#8577ff" };

/** The logo, grown to fill the screen: every place in the app is a shape it can take. */
export function RingMenu({ origin, onClose }: { origin: DOMRect | null; onClose: () => void }) {
  return (
    <DialogPrimitive.Root open={origin !== null} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <AnimatePresence>
        {origin && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Content forceMount asChild aria-describedby={undefined}>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, transition: { duration: 0.16 } }}
                transition={{ duration: 0.2 }}
                className="fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-background text-foreground outline-none"
              >
                <Places origin={origin} onClose={onClose} />
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}

function Places({ origin, onClose }: { origin: DOMRect; onClose: () => void }) {
  const { state } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  const current = useDashboardView();
  const [looking, setLooking] = useState<DashboardView | null>(null);
  const [hasLanded, setHasLanded] = useState(false);
  const leaving = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);

  // Starts as the logo it came from, and opens up on the way
  useEffect(() => {
    const timer = window.setTimeout(() => setHasLanded(true), 200);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(leaving.current);
    };
  }, []);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || reduceMotion) return;
    const place = stage.getBoundingClientRect();
    const drawn = Math.min(place.width, place.height) * 0.88;
    const from = [
      origin.left + origin.width / 2 - (place.left + place.width / 2),
      origin.top + origin.height / 2 - (place.top + place.height / 2),
    ];
    const animation = stage.animate(
      [
        { transform: `translate(${from[0]}px, ${from[1]}px) scale(${origin.width / drawn})` },
        { transform: "none" },
      ],
      { duration: 620, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    return () => animation.cancel();
  }, [origin, reduceMotion]);

  const places = useMemo(() => {
    const { spending, saving, leftover } = summarizePlan(state, "month");
    const { netWorth } = getNetWorthOutlook(state, 120);
    const inTen = projectNetWorth({ ...netWorth, months: 120 })[120];
    const hasData = hasPlanData(state);
    const tried = state.scenarios?.length ?? 0;
    return [
      { view: "plan", label: "Plan", line: hasData ? `${formatWholeMoney(spending)} a month, ${formatWholeMoney(Math.abs(leftover))} ${leftover < 0 ? "more than comes in" : "free"}` : "Where your money goes" },
      { view: "flow", label: "Flow", line: hasData ? `${formatWholeMoney(getTotalIncome(state))} in, ${formatWholeMoney(saving)} kept` : "From pay to purchase" },
      { view: "future", label: "Future", line: hasData ? `${formatWholeMoney(inTen)} in ten years` : "Where it leads" },
      { view: "lab", label: "Lab", line: tried > 0 ? `${tried} what-if${tried === 1 ? "" : "s"} running` : "What if I bought…" },
    ] as const;
  }, [state]);

  const shown = looking ?? current;
  const shape = useMemo(() => {
    const logo = getLogoState(state);
    return hasLanded ? getViewShape(shown, state, logo, designLanguage) : getLogoShape(logo);
  }, [hasLanded, shown, state, designLanguage]);

  const go = (view: DashboardView) => {
    setLooking(view);
    window.clearTimeout(leaving.current);
    leaving.current = window.setTimeout(() => {
      if (view === "transactions") openTransactions();
      else setDashboardView(view);
      onClose();
    }, reduceMotion || view === shown ? 0 : LEAVE_AFTER);
  };

  return (
    <div className="mx-auto flex min-h-full max-w-6xl flex-col px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)] sm:px-6">
      <div className="flex h-14 shrink-0 items-center justify-between">
        <DialogPrimitive.Title className="delight-serif-display text-lg font-semibold tracking-tight">Oversight</DialogPrimitive.Title>
        <DialogPrimitive.Close
          aria-label="Close"
          className="-mr-2.5 flex size-11 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-5" />
        </DialogPrimitive.Close>
      </div>

      <div className="grid flex-1 grid-rows-[minmax(9rem,1fr)_auto] items-center gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] md:grid-rows-1 md:gap-10 beside:grid-cols-2 beside:grid-rows-1">
        <div
          ref={stageRef}
          className="flex h-full min-h-0 items-center justify-center md:order-2 beside:order-2"
        >
          <RingCanvas
            shape={shape}
            sway={shown === "lab" && hasLanded ? 0.02 : 0}
            className="aspect-square w-[min(100%,42svh)] md:w-[min(100%,76svh)] beside:w-[min(100%,76svh)]"
          />
        </div>

        <nav aria-label="Go to">
          <ul onPointerLeave={(event) => event.pointerType === "mouse" && setLooking(null)}>
            {places.map(({ view, label, line }, index) => {
              const isShown = shown === view;
              return (
                <motion.li
                  key={view}
                  initial={reduceMotion ? false : { opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, delay: 0.1 + index * 0.05, ease: EASE }}
                >
                  <button
                    type="button"
                    aria-current={current === view ? "page" : undefined}
                    onClick={() => go(view)}
                    onPointerEnter={(event) => event.pointerType === "mouse" && setLooking(view)}
                    onFocus={(event) => event.currentTarget.matches(":focus-visible") && setLooking(view)}
                    className="group block w-full rounded-xl py-[min(0.6rem,0.9svh)] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      className={cn(
                        "display-number block text-[clamp(2.25rem,min(13vw,7svh),4rem)] font-semibold transition-[opacity,color] duration-200 md:text-[clamp(2.5rem,min(8vw,11.5svh),6.75rem)]",
                        !isShown && "opacity-35",
                      )}
                      style={{ color: isShown ? COLORS[view] : undefined }}
                    >
                      {label}
                    </span>
                    <span
                      className={cn(
                        "mt-1 block text-sm tabular-nums transition-opacity duration-200 md:mt-2 md:text-base beside:mt-1 beside:text-sm",
                        isShown ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {line}
                    </span>
                  </button>
                </motion.li>
              );
            })}
          </ul>
          <button
            type="button"
            onClick={() => go("transactions")}
            className="mt-2 h-11 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            Transactions
          </button>
        </nav>
      </div>
      <p className="mt-4 text-xs text-muted-foreground max-md:hidden">
        The logo is your month. Its gap is what’s left over, and its notch is today.
      </p>
    </div>
  );
}
