"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { motion, useReducedMotion } from "framer-motion";
import { X } from "lucide-react";
import { RING_SHARE, RingCanvas } from "@/components/dashboard/ring-canvas";
import { getNetWorthOutlook } from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { getTotalIncome, hasPlanData } from "@/lib/budget-plan";
import { localToday } from "@/lib/bank-csv";
import { formatIsoDate } from "@/lib/days";
import { useDesignLanguage } from "@/lib/design-language-context";
import { summarizePlan } from "@/lib/plan-summary";
import { projectNetWorth } from "@/lib/projection";
import { getDays, getLogoShape, getLogoState, getViewShape } from "@/lib/ring-shapes";
import { setDashboardView, useDashboardView, type DashboardView } from "@/lib/url-state";
import { summarizeMonth } from "@/lib/spending";
import { cn, formatWholeMoney } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;
const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
/** Gathers itself, then settles into the corner. */
const EASE_BACK = "cubic-bezier(0.6, 0, 0.16, 1)";
const CLOSE_FOR = 620;
/** Long enough to see the ring become where you're going. */
const LEAVE_AFTER = 260;
const COLORS: Partial<Record<DashboardView, string>> = { future: "var(--positive)", lab: "#8577ff" };

/** Where the logo is, and how far hovering has turned its two rings. */
export interface LogoPlace {
  rect: DOMRect;
  turns: [outer: number, inner: number];
}

/** Moves an element from wherever it is now, even mid-flight. */
function fly(element: HTMLElement, frames: { from?: string; to: string }, timing: KeyframeAnimationOptions) {
  const from = frames.from ?? getComputedStyle(element).transform;
  element.getAnimations().forEach((animation) => animation.cancel());
  return element.animate([{ transform: from }, { transform: frames.to }], { fill: "forwards", ...timing });
}

/** Puts the big ring exactly over the logo. */
function overLogo(ring: HTMLElement, logo: DOMRect) {
  const box = ring.getBoundingClientRect();
  const x = logo.left + logo.width / 2 - (box.left + box.width / 2);
  const y = logo.top + logo.height / 2 - (box.top + box.height / 2);
  return `translate(${x}px, ${y}px) scale(${logo.width / (box.width * RING_SHARE)})`;
}

/**
 * How far the name sits from its place beside the logo. Null when that place is
 * off screen, undefined when the bar hasn't got one at the moment.
 */
function besideLogo(name: HTMLElement) {
  const inBar = document.querySelector("[data-wordmark]")?.getBoundingClientRect();
  if (!inBar) return undefined;
  // Kept for screen readers alone, it's a pixel wide
  if (inBar.width < 2) return null;
  return `translateX(${inBar.left - name.getBoundingClientRect().left}px)`;
}

/** The logo, grown to fill the screen: every place in the app is a shape it can take. */
export function RingMenu({ origin, onClose }: { origin: LogoPlace | null; onClose: () => void }) {
  return origin && <OpenMenu origin={origin} onClose={onClose} />;
}

function OpenMenu({ origin, onClose }: { origin: LogoPlace; onClose: () => void }) {
  const { state, spending: log } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const reduceMotion = useReducedMotion();
  const current = useDashboardView();
  const [looking, setLooking] = useState<DashboardView | null>(null);
  const [phase, setPhase] = useState<"opening" | "open" | "closing">("opening");
  const isClosing = phase === "closing";
  const leaving = useRef(0);
  const ringRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLHeadingElement>(null);

  // There is one logo: while it's the menu, its place in the bar is empty
  useLayoutEffect(() => {
    document.documentElement.dataset.ringMenu = "";
    return () => {
      delete document.documentElement.dataset.ringMenu;
    };
  }, []);

  // Starts as the logo it came from, and opens up on the way
  useLayoutEffect(() => {
    const timer = window.setTimeout(() => setPhase((now) => (now === "opening" ? "open" : now)), 200);
    if (!reduceMotion) {
      fly(
        ringRef.current!,
        { from: overLogo(ringRef.current!, origin.rect), to: "none" },
        { duration: 620, easing: EASE_OUT },
      );
      const from = besideLogo(nameRef.current!);
      if (from) fly(nameRef.current!, { from, to: "none" }, { duration: 480, easing: EASE_OUT });
      else nameRef.current!.animate([{ opacity: 0 }, { opacity: 1 }], 200);
    }
    return () => window.clearTimeout(timer);
  }, [origin, reduceMotion]);
  useEffect(() => () => window.clearTimeout(leaving.current), []);

  // And goes back the way it came
  useLayoutEffect(() => {
    if (!isClosing) return;
    const ring = ringRef.current!;
    const name = nameRef.current!;
    const logo = document.querySelector("[data-logo] svg")?.getBoundingClientRect();
    if (reduceMotion || !logo) {
      leaving.current = window.setTimeout(onClose, 160);
      return;
    }
    // Measured at rest, then set off from wherever they had got to
    const rest = (element: HTMLElement) => {
      const from = getComputedStyle(element).transform;
      element.getAnimations().forEach((animation) => animation.cancel());
      return from;
    };
    const from = rest(ring);
    const landing = fly(ring, { from, to: overLogo(ring, logo) }, { duration: CLOSE_FOR, easing: EASE_BACK });
    landing.finished.then(onClose, () => {});

    // Scrolled down, the bar shows figures, and the name only returns with the next page
    const startedAt = performance.now();
    const nameFrom = rest(name);
    let frame = 0;
    const slide = () => {
      const to = besideLogo(name);
      const elapsed = performance.now() - startedAt;
      if (to) fly(name, { from: nameFrom, to }, { duration: CLOSE_FOR - elapsed, easing: EASE_BACK });
      else if (to === undefined && elapsed < 200) frame = requestAnimationFrame(slide);
      else name.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: "forwards" });
    };
    slide();
    return () => cancelAnimationFrame(frame);
  }, [isClosing, onClose, reduceMotion]);

  const close = () => {
    window.clearTimeout(leaving.current);
    setPhase("closing");
  };

  const places = useMemo(() => {
    const { spending, saving, leftover } = summarizePlan(state, "month");
    const { netWorth } = getNetWorthOutlook(state, 120);
    const inTen = projectNetWorth({ ...netWorth, months: 120 })[120];
    const hasData = hasPlanData(state);
    const tried = state.scenarios?.length ?? 0;
    const month = localToday().slice(0, 7);
    const { spent } = summarizeMonth(state, log, month);
    return [
      {
        view: "overview",
        label: "Overview",
        line: spent > 0
          ? `${formatWholeMoney(spent)} spent in ${formatIsoDate(month, { month: "long" })} so far`
          : "What’s really happening",
      },
      {
        view: "plan",
        label: "Plan",
        line: hasData
          ? `${formatWholeMoney(spending)} a month, ${formatWholeMoney(Math.abs(leftover))} ${leftover < 0 ? "more than comes in" : "free"}`
          : "Where your money goes",
      },
      {
        view: "flow",
        label: "Flow",
        line: hasData
          ? `${formatWholeMoney(getTotalIncome(state))} in, ${formatWholeMoney(saving)} kept`
          : "From pay to purchase",
      },
      {
        view: "future",
        label: "Future",
        line: hasData ? `${formatWholeMoney(inTen)} in ten years` : "Where it leads",
      },
      {
        view: "lab",
        label: "Lab",
        line: tried > 0 ? `${tried} what-if${tried === 1 ? "" : "s"} running` : "What if I bought…",
      },
    ] as const;
  }, [state, log]);

  const shown = looking ?? current;
  const days = useMemo(() => getDays(state, log, designLanguage), [state, log, designLanguage]);
  const shape = useMemo(() => {
    const logo = getLogoState(state);
    if (phase === "open") return getViewShape(shown, state, logo, designLanguage, days);
    return getLogoShape(logo, phase === "opening" ? origin.turns : undefined);
  }, [phase, shown, state, designLanguage, origin, days]);

  const go = (view: DashboardView) => {
    if (isClosing) return;
    setLooking(view);
    window.clearTimeout(leaving.current);
    leaving.current = window.setTimeout(
      () => {
        setDashboardView(view);
        close();
      },
      reduceMotion || view === shown ? 0 : LEAVE_AFTER,
    );
  };

  const faded = cn("transition-opacity duration-200", isClosing && "opacity-0");

  return (
    <DialogPrimitive.Root open onOpenChange={(isOpen) => !isOpen && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onCloseAutoFocus={() => document.querySelector<HTMLElement>("[data-logo]")?.focus({ preventScroll: true })}
          className="fixed inset-0 isolate z-50 overflow-y-auto overflow-x-hidden overscroll-contain text-foreground outline-none"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: isClosing ? 0 : 1 }}
            transition={{ duration: isClosing ? 0.4 : 0.2, delay: isClosing && !reduceMotion ? 0.08 : 0 }}
            className="fixed inset-0 -z-10 bg-background"
          />
          <div className="mx-auto flex min-h-full max-w-6xl flex-col px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)] sm:px-6">
            <div className="flex h-14 shrink-0 items-center justify-between">
              <DialogPrimitive.Title
                ref={nameRef}
                className="delight-serif-display text-lg font-semibold tracking-tight"
              >
                Oversight
              </DialogPrimitive.Title>
              <DialogPrimitive.Close
                aria-label="Close"
                className={cn(
                  "-mr-2.5 flex size-11 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                  faded,
                )}
              >
                <X className="size-5" />
              </DialogPrimitive.Close>
            </div>

            <div className="grid flex-1 grid-rows-[minmax(9rem,1fr)_auto] items-center gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] md:grid-rows-1 md:gap-10 beside:grid-cols-2 beside:grid-rows-1">
              <div className="flex h-full min-h-0 items-center justify-center md:order-2 beside:order-2">
                {/* The close button says the same to a keyboard or a screen reader */}
                <button
                  ref={ringRef}
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  onClick={close}
                  className={cn(
                    "aspect-square w-[min(100%,42svh)] cursor-pointer rounded-full outline-none md:w-[min(100%,76svh)] beside:w-[min(100%,76svh)]",
                    reduceMotion && faded,
                  )}
                >
                  <RingCanvas
                    shape={shape}
                    sway={shown === "lab" && phase === "open" ? 0.02 : 0}
                    beat={shown === "overview" && phase === "open" ? 1 : 0}
                    isQuick={isClosing}
                    className="size-full"
                  />
                </button>
              </div>

              <nav aria-label="Go to" className={faded}>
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
                          onFocus={(event) =>
                            event.currentTarget.matches(":focus-visible") && setLooking(view)
                          }
                          className="group block w-full rounded-xl py-[min(0.5rem,0.7svh)] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span
                            className={cn(
                              "display-number block text-[clamp(2rem,min(12vw,6svh),4rem)] font-semibold transition-[opacity,color] duration-200 md:text-[clamp(2rem,min(7.5vw,9.5svh),6rem)]",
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
              </nav>
            </div>
            <p className={cn("mt-4 text-xs text-muted-foreground max-md:hidden", faded)}>
              The logo is your month. Its gap is what’s left over, and its notch is today.
            </p>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
