"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { arrow, autoUpdate, flip, offset, shift, useFloating } from "@floating-ui/react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, X } from "lucide-react";
import type { BudgetPlan } from "@/types/budget";
import { useBudget } from "@/lib/budget-context";
import { hasPlanData } from "@/lib/budget-plan";
import { useDashboardView, type DashboardView } from "@/lib/url-state";
import { cn } from "@/lib/utils";

interface TourContext {
  plan: BudgetPlan;
  view: DashboardView;
  isWide: boolean;
}

interface TourStep {
  id: string;
  /** Matches `data-tour`; the first one on screen is pointed at. */
  target: string;
  title: string;
  body: string;
  /** Part of the tour on this screen size. */
  isShown?: (context: TourContext) => boolean;
  /** Passed over when there is nothing to point at yet. */
  isReady?: (context: TourContext) => boolean;
  /** When this grows, the visitor has done the step themselves. */
  progress?: (context: TourContext) => number;
  /** Lives in the top bar or bottom navigation, above the page. */
  isPinned?: boolean;
}

const STEPS: TourStep[] = [
  {
    id: "spending",
    target: "spending",
    title: "What do you spend a month?",
    body: "This number answers it, and follows everything you add below. Switch it to a year any time.",
    progress: ({ plan }) => (hasPlanData(plan) ? 1 : 0),
  },
  {
    id: "income",
    target: "income",
    title: "Start with what comes in",
    body: "Type “Salary 5200” and press Enter. “2400 biweekly” works too, or add a salary before tax.",
    progress: ({ plan }) => plan.incomeItems.length,
  },
  {
    id: "expense",
    target: "expense",
    title: "Then what goes out",
    body: "Same again: “Rent 1800”, Enter, and the field is ready for the next one.",
    progress: ({ plan }) => plan.budgetItems.length,
  },
  {
    id: "row",
    target: "row",
    title: "Open a row to change it",
    body: "Drag the slider and watch the totals move. Anything you do can be undone.",
    isReady: ({ plan }) => plan.budgetItems.some((item) => item.categoryId !== null),
  },
  {
    id: "views",
    target: "views",
    title: "Two more ways to look",
    body: "Flow shows where each dollar goes. Future shows what your savings grow into. Lab tries out a big decision first.",
    progress: ({ view }) => (view === "plan" ? 0 : 1),
    isPinned: true,
  },
  {
    id: "commands",
    target: "commands",
    title: "Everything, from the keyboard",
    body: "⌘K or Ctrl K adds items, does sums and jumps anywhere. Press ? for the shortcuts.",
    isShown: ({ isWide }) => isWide,
    isPinned: true,
  },
  {
    id: "add",
    target: "add",
    title: "Add from anywhere",
    body: "This button is always here. To send someone your plan, look under the ⋯ menu.",
    isShown: ({ isWide }) => !isWide,
    isPinned: true,
  },
];

const WIDE = "(min-width: 768px)";
// Room for the top bar, and for the bottom navigation on phones.
const EDGE = { top: 68, left: 16, right: 16 };

function subscribeWide(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function findTarget(name: string): HTMLElement | null {
  const matches = document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`);
  return Array.from(matches).find((element) => element.getClientRects().length > 0) ?? null;
}

/**
 * Tips that point at the real thing, one at a time. They never block the page:
 * doing what a tip says moves the tour along by itself.
 */
export function Tour({ onClose }: { onClose: () => void }) {
  const { state } = useBudget();
  const view = useDashboardView();
  const isWide = useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
  const context: TourContext = { plan: state, view, isWide };
  const [stepId, setStepId] = useState(STEPS[0].id);
  // Keep keyboard users on "Next" as one tip replaces another.
  const [holdsFocus, setHoldsFocus] = useState(false);

  const steps = STEPS.filter((step) => step.id === stepId || (step.isShown?.(context) ?? true));
  const index = steps.findIndex((step) => step.id === stepId);
  const step = steps[index];
  const nextId = steps.slice(index + 1).find((next) => next.isReady?.(context) ?? true)?.id;

  const advance = (fromButton: boolean) => {
    if (!nextId) return onClose();
    setHoldsFocus(fromButton);
    setStepId(nextId);
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.matches("input, textarea, select")) return;
      if (document.querySelector("[role=dialog], [role=menu]")) return;
      onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div aria-live="polite">
      <AnimatePresence mode="wait">
        <Tip
          key={step.id}
          step={step}
          position={`${index + 1} of ${steps.length}`}
          isLast={!nextId}
          isWide={isWide}
          progress={step.progress?.(context) ?? 0}
          offersSample={step.id === "spending" && !hasPlanData(state)}
          takesFocus={holdsFocus}
          onAdvance={advance}
          onClose={onClose}
        />
      </AnimatePresence>
    </div>
  );
}

interface TipProps {
  step: TourStep;
  position: string;
  isLast: boolean;
  isWide: boolean;
  progress: number;
  offersSample: boolean;
  takesFocus: boolean;
  onAdvance: (fromButton: boolean) => void;
  onClose: () => void;
}

function Tip({
  step,
  position,
  isLast,
  isWide,
  progress,
  offersSample,
  takesFocus,
  onAdvance,
  onClose,
}: TipProps) {
  const { openSamplePlan } = useBudget();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [floating, setFloating] = useState<HTMLElement | null>(null);
  const [arrowElement, setArrowElement] = useState<HTMLElement | null>(null);
  const [startProgress] = useState(progress);
  const nextRef = useRef<HTMLButtonElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const padding = { ...EDGE, bottom: isWide ? 16 : 92 };

  const { floatingStyles, middlewareData, placement, isPositioned } = useFloating({
    strategy: "fixed",
    // Beside the big number there is empty space; below it there isn’t.
    placement: step.id === "spending" && isWide ? "right" : "bottom-start",
    elements: { reference: target, floating },
    middleware: [
      offset(step.id === "spending" && isWide ? 24 : 14),
      flip(step.isPinned ? undefined : { padding }),
      shift({ padding: 16 }),
      arrow({ element: arrowElement, padding: 16 }),
    ],
    whileElementsMounted: (reference, tip, update) =>
      autoUpdate(
        reference,
        tip,
        () => {
          update();
          const ring = ringRef.current;
          if (!ring) return;
          const rect = reference.getBoundingClientRect();
          ring.style.borderRadius = `${(parseFloat(getComputedStyle(target ?? tip).borderTopLeftRadius) || 8) + 4}px`;
          ring.style.transform = `translate(${rect.left - 4}px, ${rect.top - 4}px)`;
          ring.style.width = `${rect.width + 8}px`;
          ring.style.height = `${rect.height + 8}px`;
        },
        // Rows and views move while they animate, so follow every frame.
        { animationFrame: true },
      ),
  });

  const advanceOnOwn = useEffectEvent(() => onAdvance(false));

  // Targets come and go with views and edits, so keep looking.
  useEffect(() => {
    let found: HTMLElement | null = null;
    const look = () => {
      if (found?.isConnected && found.getClientRects().length > 0) return;
      // The row became its editor: that's the step done.
      if (found && step.id === "row") return advanceOnOwn();
      const next = findTarget(step.target);
      if (next === found) return;
      if (next && !found && !step.isPinned) scrollToTarget(next, padding.bottom);
      found = next;
      setTarget(next);
    };
    look();
    const timer = window.setInterval(look, 120);
    return () => window.clearInterval(timer);
  }, [step, padding.bottom]);

  // Nothing can be focused until the tip has a place and becomes visible.
  useEffect(() => {
    if (isPositioned && takesFocus) nextRef.current?.focus({ preventScroll: true });
  }, [isPositioned, takesFocus]);

  // Leave a moment to see the result before moving on.
  const isDone = progress > startProgress;
  useEffect(() => {
    if (!isDone) return;
    const timer = window.setTimeout(() => advanceOnOwn(), 700);
    return () => window.clearTimeout(timer);
  }, [isDone]);

  if (!target) return null;

  const side = placement.split("-")[0];
  const layer = step.isPinned ? "z-[45]" : "z-30";
  const buttonClass =
    "inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-background focus-visible:ring-offset-2 focus-visible:ring-offset-foreground pointer-coarse:h-11";

  return (
    <>
      <motion.div
        ref={ringRef}
        aria-hidden="true"
        initial={false}
        exit={{ opacity: 0, transition: { duration: 0.1 } }}
        className={cn("pointer-events-none fixed left-0 top-0 ring-2 ring-foreground", layer)}
      />
      <div
        ref={setFloating}
        style={{ ...floatingStyles, visibility: isPositioned ? "visible" : "hidden" }}
        className={cn("w-80 max-w-[calc(100vw-2rem)]", layer)}
      >
        <motion.div
          role="group"
          aria-label={`Tour, ${position}`}
          initial={{ opacity: 0, x: side === "right" ? -10 : 0, y: side === "bottom" ? -10 : side === "top" ? 10 : 0, scale: 0.97 }}
          animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.1 } }}
          transition={{ type: "spring", stiffness: 460, damping: 34 }}
          className="relative rounded-2xl bg-foreground p-4 text-background shadow-2xl"
        >
          <span
            ref={setArrowElement}
            aria-hidden="true"
            style={{
              left: side === "right" ? -4 : middlewareData.arrow?.x,
              top: side === "right" ? middlewareData.arrow?.y : side === "bottom" ? -4 : undefined,
              bottom: side === "top" ? -4 : undefined,
            }}
            className="absolute size-3 rotate-45 rounded-[2px] bg-foreground"
          />
          <div className="flex items-start gap-2">
            <p className="flex-1 font-semibold leading-snug">{step.title}</p>
            <button
              type="button"
              onClick={onClose}
              aria-label="Skip the tour"
              title="Skip (Esc)"
              className="-mr-2 -mt-2 flex size-9 shrink-0 items-center justify-center rounded-full opacity-70 outline-none transition-opacity hover:opacity-100 focus-visible:ring-2 focus-visible:ring-background pointer-coarse:size-11"
            >
              <X className="size-4" />
            </button>
          </div>
          <p className="mt-1 text-pretty text-sm opacity-80">{step.body}</p>
          <div className="mt-4 flex items-center gap-2">
            <span className="flex-1 text-xs tabular-nums opacity-60">{position}</span>
            {offersSample && (
              <button
                type="button"
                onClick={openSamplePlan}
                className={cn(buttonClass, "hover:bg-background/15")}
              >
                Try a sample
              </button>
            )}
            <button
              type="button"
              ref={nextRef}
              onClick={() => onAdvance(true)}
              className={cn(buttonClass, "bg-background text-foreground hover:bg-background/85")}
            >
              {isLast ? "Done" : "Next"}
              {!isLast && <ArrowRight className="size-3.5" aria-hidden="true" />}
            </button>
          </div>
        </motion.div>
      </div>
    </>
  );
}

const TIP_ROOM = 190;

function scrollToTarget(element: HTMLElement, bottomEdge: number) {
  const { top, bottom } = element.getBoundingClientRect();
  if (top >= EDGE.top && bottom <= window.innerHeight - bottomEdge - TIP_ROOM) return;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollBy({
    top: top - Math.max(EDGE.top + 16, window.innerHeight * 0.25),
    behavior: reduceMotion ? "auto" : "smooth",
  });
}
