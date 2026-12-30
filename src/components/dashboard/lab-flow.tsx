"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { BigAmount, BigText, Chips, Dial, widthInEms } from "@/components/dashboard/lab-flow-inputs";
import { LabChart, MonthAxis } from "@/components/dashboard/lab-chart";
import { PayPaths } from "@/components/dashboard/lab-paths";
import { MonthSelect, roomyMax, YearSelect } from "@/components/dashboard/lab-fields";
import { EASE_OUT, getTintColor } from "@/components/dashboard/lab-visuals";
import { WaysToBuy } from "@/components/dashboard/lab-ways";
import { Money } from "@/components/dashboard/money";
import { lengthOptions } from "@/components/dashboard/scenario-editor";
import { Segmented } from "@/components/dashboard/segmented";
import { getBend, NO_BEND, SimulationField } from "@/components/dashboard/simulation-field";
import {
  addMonths,
  buyNow,
  HOLDS,
  SHARES_HELD,
  formatPrice,
  getGrantOutcome,
  getLatestGrant,
  getSharesOutcome,
  isPurchase,
  withGross,
  createBlankScenario,
  describeInLeftover,
  getAnswer,
  getMoneyBy,
  getStart,
  getWait,
  guessTemplate,
  hasAmount,
  monthsBetween,
  simulate,
  summarizeLoan,
  type ScenarioTemplate,
  type SimulationInput,
} from "@/lib/lab";
import { getTint, type Description } from "@/lib/lab-colors";
import { findCounted, pickSalary, type LabOwn } from "@/lib/lab-own";
import {
  countShares, describeMonths, formatSharePrice, getPriceInCad, USUAL_USD_RATE,
} from "@/lib/stock";
import { withSchedule } from "@/components/dashboard/vesting-fields";
import { useStage, type LabRequest } from "@/lib/assistant/stage";
import { useDesignLanguage } from "@/lib/design-language-context";
import { useVisibleArea } from "@/lib/use-visible-area";
import { cn, formatPercent, formatWholeMoney } from "@/lib/utils";
import type {
  GrantScenario, PayScenario, PurchaseScenario, Scenario, ScenarioLoan, SharesHeld, SharesScenario, Vesting,
} from "@/types/budget";

type Step = "name" | "count" | "cost" | "amount" | "vesting" | "pay" | "loan" | "living" | "when" | "result";

function getSteps(asked: ScenarioTemplate, template: ScenarioTemplate, draft: Scenario): Step[] {
  const name: Step[] = asked === "purchase" || asked === "monthly" ? ["name"] : [];
  const loan: Step[] = isPurchase(draft) && draft.loan ? ["loan"] : [];
  switch (template) {
    case "purchase":
    case "car":
      // Saving up says when by itself
      if (isPurchase(draft) && draft.savingUp) return [...name, "amount", "pay", "result"];
      return [...name, "amount", "pay", ...loan, "when", "result"];
    case "home":
      return [...name, "amount", "loan", "living", "when", "result"];
    case "pay":
    case "monthly":
      return [...name, "amount", "when", "result"];
    case "shares": {
      const cost: Step[] = draft.kind === "shares" && HOLDS[draft.holds].cost ? ["cost"] : [];
      return ["name", "count", ...cost, "amount", "when", "result"];
    }
    case "grant": {
      // More of what the salary already comes with needs no name or price
      const isMore = draft.kind === "grant" && getLatestGrant(draft.pay) !== undefined;
      return isMore
        ? ["count", "vesting", "when", "result"]
        : ["name", "count", "amount", "vesting", "when", "result"];
    }
  }
}

function getAmount(scenario: Scenario): number {
  if (scenario.kind === "cash") return Math.abs(scenario.amount);
  if (scenario.kind === "grant") return scenario.vesting.price;
  return scenario.kind === "pay" ? scenario.gross : scenario.price;
}

/** The other way round. Money that goes out stays going out. */
function withAmount(scenario: Scenario, amount: number, isOut: boolean): Scenario {
  if (scenario.kind === "cash") return { ...scenario, amount: isOut ? -amount : amount };
  if (scenario.kind === "grant") return { ...scenario, vesting: { ...scenario.vesting, price: amount } };
  return scenario.kind === "pay" ? withGross(scenario, amount) : { ...scenario, price: amount };
}

/** What has been said about it so far. Suggestions left alone say nothing. */
function describeForTint(said: Scenario, initial: Scenario): Description {
  // Weighing up how to pay doesn't change what it is
  const draft = isPurchase(said) ? buyNow(said) : said;
  const details: string[] = [];
  if (isPurchase(draft) && isPurchase(initial)) {
    const { loan } = draft;
    if (Boolean(loan) !== Boolean(initial.loan)) details.push(loan ? "financed" : "in full");
    if (loan && loan.annualRate !== initial.loan?.annualRate) details.push(`rate ${loan.annualRate}`);
    if (loan && loan.months !== initial.loan?.months) details.push(`months ${loan.months}`);
    if (draft.monthlySavings !== initial.monthlySavings) details.push(`rent ${draft.monthlySavings}`);
    if (draft.monthlyCosts !== initial.monthlyCosts) details.push(`costs ${draft.monthlyCosts}`);
  }
  if (draft.kind === "shares") details.push(draft.holds, `count ${draft.count}`, `cost ${draft.cost}`);
  if (draft.kind === "grant") {
    const { shares, months, every, cliff } = draft.vesting;
    details.push(`count ${shares}`, `vests ${months} ${every} ${cliff}`);
  }
  if (draft.startMonth !== initial.startMonth) details.push(draft.startMonth);
  return {
    name: draft.label === initial.label ? "" : draft.label,
    amount: getAmount(draft) === getAmount(initial) ? 0 : getAmount(draft),
    details,
  };
}

/** From 0, nothing said yet, to 1, the whole picture. */
function getCertainty(step: Step, index: number, count: number, draft: Scenario, initial: Scenario) {
  const typed =
    step === "name"
      ? 1 - 0.82 ** draft.label.trim().length
      : step === "amount" && getAmount(draft) !== getAmount(initial)
        ? 1 - 0.6 ** String(getAmount(draft)).length
        : 0;
  return Math.min(1, (index + typed) / (count - 1));
}

/** The usual share paid up front, until you say otherwise. */
const DOWN_SHARE: Partial<Record<ScenarioTemplate, number>> = { home: 0.2, car: 1 / 7 };

function getQuestion(step: Step, asked: ScenarioTemplate, template: ScenarioTemplate, draft: Scenario): string {
  // "a truck" reads as "the truck"
  const name = draft.label.trim().replace(/^(an?|the|my|some)\s+/i, "");
  switch (step) {
    case "name":
      if (template === "shares" || template === "grant") return "Which company?";
      return template === "monthly" ? "What’s the new cost?" : "What do you want to buy?";
    case "count":
      return template === "grant" ? "How many shares would you get?" : "How many do you have?";
    case "vesting":
      return "How would they vest?";
    case "cost":
      return (draft.kind === "shares" && HOLDS[draft.holds].cost) || "";
    case "amount":
      if (template === "shares") return "What price do they reach?";
      if (template === "grant") return "What’s one share worth today?";
      if (draft.kind === "pay") return "What would you make?";
      if (template === "pay") return "How much would your pay change each month?";
      if (template === "monthly") return `How much is ${name || "it"} a month?`;
      if (asked === "home") return "What would the home cost?";
      if (asked === "car") return "What would the car cost?";
      return `How much for ${name ? `the ${name}` : "it"}?`;
    case "pay":
      return "How would you pay?";
    case "loan":
      return template === "home" ? "Your mortgage payment" : "Your loan payment";
    case "living":
      return "What changes each month?";
    case "when":
      if (template === "shares") return "When do they get there?";
      if (template === "grant") return "When would it start?";
      return template === "pay" || template === "monthly" ? "When would it start?" : "When?";
    case "result":
      return "The result";
  }
}

/** The simulation runs behind every question, kept clear of its controls. */
const FIELD: Record<Step, { opacity: number; y: string }> = {
  name: { opacity: 1, y: "-12%" },
  count: { opacity: 0.8, y: "-9%" },
  cost: { opacity: 0.8, y: "-9%" },
  amount: { opacity: 0.8, y: "-9%" },
  vesting: { opacity: 0.4, y: "-36%" },
  pay: { opacity: 0, y: "-20%" },
  loan: { opacity: 0.4, y: "-36%" },
  living: { opacity: 0.4, y: "-34%" },
  when: { opacity: 0.6, y: "-24%" },
  result: { opacity: 0.35, y: "-32%" },
};

const FULL_CLIP = "inset(0px 0px 0px 0px round 0px)";

export interface Box {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

function toClip({ top, left, right, bottom }: Box): string {
  const { innerWidth, innerHeight } = window;
  const edges = [top, innerWidth - right, innerHeight - bottom, left];
  return `inset(${edges.map((edge) => `${Math.max(0, Math.round(edge))}px`).join(" ")} round 16px)`;
}

export interface LabFlowProps {
  template: ScenarioTemplate;
  /** A starting point: usual rates, but no name or price. */
  initial: Scenario;
  /** Tints that other scenarios already have. */
  takenTints: number[];
  /** What was tapped. The screen grows out of it. */
  origin: Box;
  assumptions: Omit<SimulationInput, "scenarios">;
  income: number;
  rent: number;
  leftNow: number;
  /** The salaries and investments it can be tied to. */
  own: LabOwn;
  /** Saves it and says where it landed, so the screen can shrink into it. */
  onSave: (scenario: Scenario) => Box | null;
  onClosed: () => void;
  /** Once the page behind can take focus again. */
  onReturnFocus: () => void;
  /** The assistant answers the questions, up to this result. A tap on anything takes over. */
  playedFor?: Pick<LabRequest, "scenario" | "keep" | "onShown">;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The first time through a decision: one big question at a time. */
export function LabFlow({
  template: asked,
  initial: blank,
  takenTints,
  origin,
  assumptions,
  income,
  rent,
  leftNow,
  own,
  onSave,
  onClosed,
  onReturnFocus,
  playedFor,
}: LabFlowProps) {
  const reduceMotion = useReducedMotion();
  const uncovered = useVisibleArea();
  const covered = useStage("covered");
  const [isPlaying, setIsPlaying] = useState(playedFor !== undefined);
  // On a phone the chat takes the bottom of the screen, much like a keyboard does
  const visible = uncovered ?? (playedFor && covered > 0 ? { top: 0, height: window.innerHeight - covered } : null);
  // Naming a home or a car changes the questions that follow
  const [{ template, initial }, setStart] = useState({ template: asked, initial: blank });
  const [draft, setDraft] = useState(initial);
  const [step, setStep] = useState<Step>(() => getSteps(asked, template, initial)[0]);
  const [direction, setDirection] = useState(1);
  const [leavingTo, setLeavingTo] = useState<Box | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const steps = getSteps(asked, template, draft);
  const index = steps.indexOf(step);
  const isLeaving = leavingTo !== null;
  const canContinue =
    step === "name"
      ? draft.label.trim() !== ""
      : step === "count"
        ? (draft.kind === "shares" && draft.count > 0) || (draft.kind === "grant" && draft.vesting.shares > 0)
        : step !== "amount" || hasAmount(draft);

  // Straight away, so a phone still counts the tap when the next field takes
  // focus. Otherwise its keyboard stays shut.
  const goTo = (next: number) =>
    flushSync(() => {
      setDirection(next > index ? 1 : -1);
      setStep(steps[next]);
    });
  const choosePath = useCallback(
    (chosen: PurchaseScenario) => {
      const from = getSteps(asked, template, chosen);
      setDraft(chosen);
      setDirection(1);
      setStep(from[from.indexOf("pay") + 1]);
    },
    [asked, template],
  );
  const tintFor = (scenario: Scenario) => getTint(initial.tint ?? 0, describeForTint(scenario, initial), takenTints);
  const tint = tintFor(draft);
  const save = (finished = draft) => {
    if (isLeaving) return;
    let landed: Box | null = null;
    flushSync(() => {
      landed = onSave({ ...finished, tint: tintFor(finished) });
    });
    setLeavingTo(landed ?? origin);
  };
  const understand = () => {
    if (draft.kind === "shares") return setDraft({ ...draft, counted: findCounted(draft.label, own) });
    if (asked !== "purchase") return;
    const guess = guessTemplate(draft.label);
    if (guess === template) return;
    const { id, startMonth, label, tint } = blank;
    const start = { ...createBlankScenario(guess, { id, startMonth, income, rent }), label, tint };
    setStart({ template: guess, initial: start });
    setDraft({ ...start, label: draft.label });
  };
  const next = () => {
    if (!canContinue) return;
    if (step === "result") save();
    else {
      if (step === "name") understand();
      goTo(index + 1);
    }
  };

  /** The same steps a person takes, at a pace you can follow. */
  const play = useEffectEvent(async (isCancelled: () => boolean) => {
    if (!playedFor) return;
    const { scenario, keep, onShown } = playedFor;
    const pause = reduceMotion ? 120 : 1;
    const { label } = scenario;
    let current: Scenario = initial;
    const update = (next: Scenario) => {
      current = next;
      setDraft(next);
    };
    const show = (next: Step) => {
      setDirection(1);
      setStep(next);
    };
    const order = getSteps(asked, template, scenario);
    for (const at of order) {
      if (isCancelled()) return;
      show(at);
      if (at === "name") {
        for (let end = 1; end <= label.length && !isCancelled(); end += 1) {
          update({ ...current, label: label.slice(0, end) });
          await wait(Math.min(45, 600 / label.length) * pause);
        }
        await wait(260);
      } else if (at === "amount") {
        const digits = String(Math.round(getAmount(scenario)));
        for (let end = 1; end <= digits.length && !isCancelled(); end += 1) {
          const typed = Number(digits.slice(0, end));
          update({ ...withAmount(current, typed, scenario.kind === "cash" && scenario.amount < 0), label });
          await wait(90 * pause);
        }
        await wait(480);
      } else if (at === "pay") {
        await wait(900);
      } else if (at !== "result") {
        // The usual figures first, so the change to what was asked for can be seen
        await wait(320);
        update({ ...scenario, tint: current.tint });
        await wait(620);
      }
    }
    if (isCancelled()) return;
    update({ ...scenario, tint: current.tint });
    await wait(420);
    setIsPlaying(false);
    onShown();
    if (keep) save(current);
  });
  useEffect(() => {
    if (!isPlaying) return;
    let isCancelled = false;
    // Once the screen has grown to its full size
    const timer = window.setTimeout(() => void play(() => isCancelled), 500);
    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
    };
  }, [isPlaying]);
  const takeOver = () => {
    if (!isPlaying) return;
    setIsPlaying(false);
    playedFor?.onShown();
  };

  // Focus goes to the screen's own field, or else its question. Fields take it as they
  // mount, but not when you're back before the last one has finished leaving.
  useEffect(() => {
    // The person may be writing to the assistant
    if (playedFor) return;
    const target = TYPED_STEPS.includes(step) ? "input" : "[data-question]";
    contentRef.current
      ?.querySelector<HTMLElement>(`[data-step="${step}"] ${target}`)
      ?.focus({ preventScroll: true });
  }, [step, playedFor]);

  const purchase = isPurchase(draft) ? draft : null;
  const certainty = getCertainty(step, index, steps.length, draft, initial);
  const { designLanguage } = useDesignLanguage();
  const accent = getTintColor(tint, designLanguage);
  const color = "var(--lab-color)";
  const { months, thisMonth } = assumptions;
  const bend = useMemo(() => {
    if (!hasAmount(draft)) return NO_BEND;
    const { values, baseline } = simulate({ ...assumptions, scenarios: [draft] });
    return getBend(
      values[months] - baseline[months],
      baseline[months] - baseline[0],
      getStart(draft, thisMonth),
      months,
    );
  }, [assumptions, draft, months, thisMonth]);

  return (
    <DialogPrimitive.Root
      open
      modal={!playedFor}
      onOpenChange={(open) => {
        if (open || isLeaving) return;
        takeOver();
        setLeavingTo(origin);
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          asChild
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => playedFor && event.preventDefault()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!playedFor) onReturnFocus();
          }}
          onPointerDownCapture={takeOver}
          onInteractOutside={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            const isButton = (event.target as HTMLElement).closest("button, select, [role=slider]");
            if (event.key !== "Enter" || isButton || event.nativeEvent.isComposing) return;
            event.preventDefault();
            next();
          }}
        >
          <motion.div
            ref={contentRef}
            // Clipped, not hidden: focusing a field as it slides in must not scroll this
            style={{ "--lab-color": accent } as React.CSSProperties}
            className="lab-color fixed inset-0 z-[70] overflow-clip bg-background text-foreground outline-none"
            initial={reduceMotion ? { opacity: 0 } : { clipPath: toClip(origin), opacity: 0.4 }}
            animate={
              isLeaving
                ? reduceMotion
                  ? { opacity: 0 }
                  : { clipPath: toClip(leavingTo), opacity: 0 }
                : reduceMotion
                  ? { opacity: 1 }
                  : { clipPath: FULL_CLIP, opacity: 1 }
            }
            transition={
              isLeaving
                ? {
                    clipPath: { duration: 0.45, ease: EASE_OUT },
                    opacity: reduceMotion ? { duration: 0.15 } : { duration: 0.16, delay: 0.32 },
                  }
                : { duration: reduceMotion ? 0.15 : 0.45, ease: EASE_OUT, opacity: { duration: 0.15 } }
            }
            onAnimationComplete={() => isLeaving && onClosed()}
          >
            {/* What shrinks into the card is a piece of its colour */}
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{ background: "color-mix(in oklab, var(--lab-color) 55%, var(--card))" }}
              initial={false}
              animate={{ opacity: isLeaving && leavingTo !== origin && !reduceMotion ? 1 : 0 }}
              transition={{ duration: 0.3, ease: EASE_OUT }}
            />
            <motion.div
              className="absolute inset-x-0 mx-auto flex max-w-6xl flex-col px-4 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-8"
              style={
                visible
                  ? { top: visible.top, height: visible.height, paddingBottom: 12 }
                  : { top: 0, bottom: 0, paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }
              }
              animate={{ opacity: isLeaving ? 0 : 1 }}
              transition={{ duration: 0.14 }}
            >
              <motion.div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-1/2 w-screen -translate-x-1/2"
                initial={false}
                animate={FIELD[step]}
                transition={{ duration: 0.6, ease: EASE_OUT }}
              >
                <SimulationField bend={bend} color={accent} certainty={certainty} className="size-full" />
              </motion.div>
              <header className="relative flex h-11 shrink-0 items-center gap-3">
                <IconButton
                  label="Back"
                  isHidden={index === 0}
                  onClick={() => goTo(index - 1)}
                  className="-ml-2.5"
                >
                  <ArrowLeft className="size-5" />
                </IconButton>
                <div
                  role="progressbar"
                  aria-label="Progress"
                  aria-valuemin={1}
                  aria-valuemax={steps.length}
                  aria-valuenow={index + 1}
                  className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/10"
                >
                  <motion.div
                    className="h-full rounded-full"
                    style={{ originX: 0, background: color }}
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: (index + 1) / steps.length }}
                    transition={{ type: "spring", stiffness: 220, damping: 30 }}
                  />
                </div>
                <DialogPrimitive.Close asChild>
                  <IconButton label="Close" className="-mr-2.5">
                    <X className="size-5" />
                  </IconButton>
                </DialogPrimitive.Close>
              </header>

              <div className="relative -mx-3 min-h-0 flex-1">
                <AnimatePresence initial={false} custom={direction}>
                  <motion.section
                    key={step}
                    data-step={step}
                    custom={direction}
                    variants={STEP_VARIANTS}
                    initial="enter"
                    animate="center"
                    exit="exit"
                    transition={{ duration: 0.32, ease: EASE_OUT }}
                    className="absolute inset-0 flex flex-col items-center gap-4 overflow-y-auto overflow-x-hidden overscroll-contain px-3 pb-3 pt-4 text-center sm:gap-6 sm:pt-6 beside:gap-3 beside:pt-2 snug:gap-2 snug:pt-1 squat:gap-2 squat:pt-0"
                  >
                    <DialogPrimitive.Title asChild>
                      <h2
                        data-question=""
                        tabIndex={-1}
                        className={cn(
                          "shrink-0 text-balance text-2xl font-semibold tracking-tight outline-none sm:text-4xl beside:text-3xl snug:text-xl squat:text-xl",
                          step === "result" && "sr-only",
                        )}
                      >
                        {getQuestion(step, asked, template, draft)}
                      </h2>
                    </DialogPrimitive.Title>

                    {step === "name" && (
                      <div className="flex w-full flex-1 items-center">
                        <BigText
                          label="Name"
                          value={draft.label}
                          placeholder="Anything"
                          color={color}
                          isTypedFor={isPlaying}
                          onChange={(label) => setDraft({ ...draft, label })}
                        />
                      </div>
                    )}

                    {step === "count" && draft.kind === "shares" && (
                      <CountStep draft={draft} color={color} isTypedFor={isPlaying} onChange={setDraft} />
                    )}

                    {step === "count" && draft.kind === "grant" && (
                      <GrantCountStep draft={draft} color={color} isTypedFor={isPlaying} onChange={setDraft} />
                    )}

                    {step === "vesting" && draft.kind === "grant" && (
                      <VestingStep draft={draft} onChange={setDraft} />
                    )}

                    {step === "cost" && draft.kind === "shares" && (
                      <CostStep draft={draft} color={color} isTypedFor={isPlaying} onChange={setDraft} />
                    )}

                    {step === "amount" && draft.kind === "pay" && (
                      <SalaryStep draft={draft} own={own} color={color} isTypedFor={isPlaying} onChange={setDraft} />
                    )}

                    {step === "amount" && draft.kind !== "pay" && (
                      <AmountStep
                        // Going back and on again before this has left would bring back
                        // the last template's down payment share
                        key={template}
                        template={template}
                        draft={draft}
                        color={color}
                        income={income}
                        leftNow={leftNow}
                        isTypedFor={isPlaying}
                        onChange={setDraft}
                      />
                    )}

                    {step === "pay" && purchase && (
                      <PayPaths
                        draft={purchase}
                        initialLoan={isPurchase(initial) ? initial.loan : undefined}
                        color={color}
                        leftNow={leftNow}
                        thisMonth={thisMonth}
                        onChoose={choosePath}
                      />
                    )}

                    {step === "loan" && purchase?.loan && (
                      <LoanStep draft={purchase} loan={purchase.loan} color={color} onChange={setDraft} />
                    )}

                    {step === "living" && purchase && (
                      <LivingStep draft={purchase} color={color} onChange={setDraft} />
                    )}

                    {step === "when" && (
                      <WhenStep draft={draft} assumptions={assumptions} onChange={setDraft} />
                    )}

                    {step === "result" && (
                      <ResultStep draft={draft} color={color} assumptions={assumptions} leftNow={leftNow} onChange={setDraft} />
                    )}
                  </motion.section>
                </AnimatePresence>
              </div>

              {/* The last question's button lights up: the answer is one tap away */}
              <motion.div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 mx-auto h-28 max-w-lg"
                style={{ background: "radial-gradient(closest-side, var(--lab-color), transparent)" }}
                initial={false}
                animate={{ opacity: index === steps.length - 2 && step !== "pay" ? 0.5 : 0 }}
                transition={{ duration: 0.6, ease: EASE_OUT }}
              />
              {step !== "pay" && (
                <button
                  type="button"
                  disabled={!canContinue}
                  onClick={next}
                  // Leaves the keyboard up between two typed answers
                  onPointerDown={(event) => event.preventDefault()}
                  className="relative mx-auto mt-2 h-14 w-full max-w-md shrink-0 touch-manipulation rounded-full sm:h-16 sm:text-lg beside:h-14 snug:h-12 squat:h-11 bg-foreground text-base font-semibold text-background outline-none transition-[opacity,transform] duration-150 active:scale-[0.98] disabled:bg-foreground/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  {step === "result"
                    ? "Save to Lab"
                    : index === steps.length - 2
                      ? "See what happens"
                      : "Next"}
                </button>
              )}
            </motion.div>
          </motion.div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** These open with a field, so the keyboard stays up from one to the next. */
const TYPED_STEPS: Step[] = ["name", "count", "cost", "amount"];

const STEP_VARIANTS = {
  enter: (direction: number) => ({ opacity: 0, x: direction * 72 }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({
    opacity: 0,
    x: direction * -72,
    pointerEvents: "none" as const,
    transition: { duration: 0.16 },
  }),
};

function IconButton({
  label,
  isHidden,
  className,
  ...props
}: React.ComponentProps<"button"> & { label: string; isHidden?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      className={cn(
        "flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        isHidden && "invisible",
        className,
      )}
      {...props}
    />
  );
}

/** A result that rolls, as large as it can be on one line. */
function BigMoney({ value, share = 24 }: { value: number; share?: number }) {
  return (
    <Money
      whole
      value={value}
      className="display-number block text-[length:min(14rem,calc(86vw/var(--ems)),var(--tallest))] snug:text-[length:min(calc(86vw/var(--ems)),calc(var(--tallest)*0.75))] font-semibold transition-[font-size] duration-200 beside:text-[length:min(9rem,calc(41vw/var(--ems)),24dvh)]"
      style={{ "--ems": widthInEms(formatWholeMoney(value)), "--tallest": `${share}dvh` } as React.CSSProperties}
    />
  );
}

function describeAmount(draft: Scenario, template: ScenarioTemplate, income: number, leftNow: number) {
  const amount = getAmount(draft);
  if (amount === 0) return "";
  if (draft.kind === "shares") {
    const { value, exercise } = getSharesOutcome(draft);
    if (value === 0) return `Below the ${formatPrice(draft.cost)} exercise price`;
    return `${formatWholeMoney(value - exercise)} before tax`;
  }
  if (draft.kind === "grant") {
    const { shares, currency, rate } = draft.vesting;
    const inCad = shares * getPriceInCad({ price: amount, currency, rate });
    return `${formatWholeMoney(inCad)}${currency === "USD" ? " Canadian" : ""} before tax`;
  }
  if (template === "pay") {
    return income > 0 ? `${formatPercent((amount / income) * 100)} of what you bring in` : "";
  }
  if (template === "monthly") return `${formatWholeMoney(amount * 12)} a year`;
  const years = income > 0 ? amount / (income * 12) : 0;
  return (
    describeInLeftover(amount, leftNow) ||
    (years > 0 ? `${Number(years.toFixed(1))}× what you bring in a year` : "")
  );
}

function AmountStep({
  template,
  draft,
  color,
  income,
  leftNow,
  isTypedFor,
  onChange,
}: {
  template: ScenarioTemplate;
  draft: Scenario;
  color: string;
  income: number;
  leftNow: number;
  isTypedFor: boolean;
  onChange: (draft: Scenario) => void;
}) {
  const isMore = template === "pay" && draft.label === "Raise";
  // A new price keeps the same share down, however it's typed.
  const [downShare] = useState(() =>
    isPurchase(draft) && draft.loan && draft.price > 0
      ? draft.loan.downPayment / draft.price
      : (DOWN_SHARE[template] ?? 0),
  );
  return (
    <>
      {template === "pay" && draft.kind === "cash" && (
        <Segmented
          label="Direction"
          value={isMore ? "in" : "out"}
          options={[
            { value: "out", label: "Less pay" },
            { value: "in", label: "More pay" },
          ]}
          onChange={(way) =>
            onChange({
              ...draft,
              label: way === "in" ? "Raise" : "Pay cut",
              amount: Math.abs(draft.amount) * (way === "in" ? 1 : -1),
            })
          }
        />
      )}
      {draft.kind === "grant" && (
        <Segmented
          label="In"
          value={draft.vesting.currency}
          options={[
            { value: "CAD", label: "Canadian dollars" },
            { value: "USD", label: "US dollars" },
          ]}
          onChange={(currency) =>
            onChange({
              ...draft,
              vesting: { ...draft.vesting, currency, rate: currency === "USD" ? USUAL_USD_RATE : undefined },
            })
          }
        />
      )}
      <BigAmount
        // Taking over starts from what was typed so far
        key={isTypedFor ? "watched" : "typed"}
        isTypedFor={isTypedFor}
        label="Amount"
        value={getAmount(draft)}
        color={color}
        onChange={(value) => {
          if (!isPurchase(draft)) return onChange(withAmount(draft, value, !isMore));
          onChange({
            ...draft,
            price: value,
            ...(draft.loan && {
              loan: { ...draft.loan, downPayment: Math.round(value * downShare) },
            }),
          });
        }}
      />
      <p className="min-h-6 shrink-0 text-base tabular-nums text-muted-foreground sm:text-xl">
        {describeAmount(draft, template, income, leftNow)}
      </p>
    </>
  );
}

const HINT = "min-h-6 shrink-0 text-balance text-base tabular-nums text-muted-foreground sm:text-xl snug:text-sm squat:text-sm";

/** As a new salary or as a raise in percent: people get told either. */
function SalaryStep({
  draft,
  own,
  color,
  isTypedFor,
  onChange,
}: {
  draft: PayScenario;
  own: LabOwn;
  color: string;
  isTypedFor: boolean;
  onChange: (draft: Scenario) => void;
}) {
  const [percent, setPercent] = useState<number | null>(null);
  const now = draft.pay.gross;
  const toGross = (more: number, from = now) => (more > 0 ? Math.round(from * (1 + more / 100)) : 0);
  const change = ((draft.gross - now) / now) * 100;
  const before = `${formatWholeMoney(now)} a year before tax`;
  return (
    <>
      <Segmented
        label="Say it as"
        value={percent === null ? "salary" : "percent"}
        options={[
          { value: "salary", label: "New salary" },
          { value: "percent", label: "Raise in %" },
        ]}
        onChange={(way) => setPercent(way === "salary" ? null : draft.gross > now ? Math.round(change * 10) / 10 : 0)}
      />
      <BigAmount
        key={`${isTypedFor} ${percent === null}`}
        isTypedFor={isTypedFor}
        label={percent === null ? "New salary" : "Raise in percent"}
        unit={percent === null ? "money" : "percent"}
        value={percent ?? draft.gross}
        color={color}
        onChange={(value) => {
          if (percent !== null) setPercent(value);
          onChange(withGross(draft, percent === null ? value : toGross(value)));
        }}
      />
      <p className={HINT}>
        {draft.gross === 0
          ? `Now ${draft.isEstimated ? "about " : ""}${before}${draft.isEstimated ? ", going by your take-home" : ""}`
          : percent === null
            ? `${change < 0 ? "Down" : "Up"} ${formatPercent(Math.abs(change))} from ${before}`
            : `${formatWholeMoney(draft.gross)} a year, from ${formatWholeMoney(now)} before tax`}
      </p>
      {own.salaries.length > 1 && (
        <Chips
          label="Whose pay"
          value={draft.incomeId}
          options={own.salaries.slice(0, 3).map(({ incomeId, label }) => ({ value: incomeId ?? "", label }))}
          onChange={(id) => {
            const salary = own.salaries.find(({ incomeId }) => incomeId === id);
            if (!salary) return;
            const next = { ...draft, ...pickSalary(salary) };
            onChange(withGross(next, percent === null ? draft.gross : toGross(percent, salary.pay.gross)));
          }}
        />
      )}
    </>
  );
}

interface SharesStepProps {
  draft: SharesScenario;
  color: string;
  isTypedFor: boolean;
  onChange: (draft: Scenario) => void;
}

const HOLDS_HINTS: Record<SharesHeld, string> = {
  shares: "Yours already. Half of what they gain is taxed.",
  options: "The right to buy at a set price.",
  units: "Shares you get when they vest, taxed like pay.",
};

function CountStep({ draft, color, isTypedFor, onChange }: SharesStepProps) {
  return (
    <>
      <Segmented
        label="What you have"
        value={draft.holds}
        options={SHARES_HELD.map((value) => ({ value, label: HOLDS[value].label }))}
        onChange={(holds) => onChange({ ...draft, holds })}
      />
      <BigAmount
        key={isTypedFor ? "watched" : "typed"}
        isTypedFor={isTypedFor}
        label="How many"
        unit="count"
        value={draft.count}
        color={color}
        onChange={(count) => onChange({ ...draft, count })}
      />
      <p className={HINT}>{HOLDS_HINTS[draft.holds]}</p>
    </>
  );
}

function CostStep({ draft, color, isTypedFor, onChange }: SharesStepProps) {
  const { count, cost, holds } = draft;
  return (
    <>
      <BigAmount
        key={isTypedFor ? "watched" : "typed"}
        isTypedFor={isTypedFor}
        label="Each"
        value={cost}
        color={color}
        onChange={(next) => onChange({ ...draft, cost: next })}
      />
      <p className={HINT}>
        {cost > 0
          ? `${formatWholeMoney(count * cost)} for all ${count.toLocaleString("en-US")}`
          : holds === "shares"
            ? "Leave it at $0 if you got them for next to nothing."
            : "What you’d pay for each share."}
      </p>
    </>
  );
}

/** As shares or as what they're worth today: offers come either way. */
function GrantCountStep({
  draft,
  color,
  isTypedFor,
  onChange,
}: {
  draft: GrantScenario;
  color: string;
  isTypedFor: boolean;
  onChange: (draft: Scenario) => void;
}) {
  const { vesting, pay } = draft;
  const [worth, setWorth] = useState<number | null>(null);
  const each = getPriceInCad(vesting);
  const latest = getLatestGrant(pay);
  const setShares = (shares: number) => onChange({ ...draft, vesting: { ...vesting, shares } });
  return (
    <>
      {latest && (
        <Segmented
          label="Say it as"
          value={worth === null ? "shares" : "worth"}
          options={[
            { value: "shares", label: "Shares" },
            { value: "worth", label: "What it’s worth" },
          ]}
          onChange={(way) => setWorth(way === "shares" ? null : Math.round(vesting.shares * each))}
        />
      )}
      <BigAmount
        key={`${isTypedFor} ${worth === null}`}
        isTypedFor={isTypedFor}
        label={worth === null ? "How many" : "Worth"}
        unit={worth === null ? "count" : "money"}
        value={worth ?? vesting.shares}
        color={color}
        onChange={(value) => {
          if (worth === null) return setShares(value);
          setWorth(value);
          // Part of a share still counts as one
          setShares(Math.ceil(value / each));
        }}
      />
      <p className={HINT}>
        {!latest
          ? "In all, over the whole grant."
          : vesting.shares === 0
            ? `At ${formatSharePrice(vesting)} each, like the ${latest.name} you already get`
            : worth === null
              ? `${formatWholeMoney(vesting.shares * each)}${vesting.currency === "USD" ? " Canadian" : ""} before tax, at ${formatSharePrice(vesting)} each`
              : `About ${countShares(vesting.shares)} at ${formatSharePrice(vesting)} each`}
      </p>
    </>
  );
}

const VEST_LENGTHS = [12, 24, 36, 48];

function VestingStep({ draft, onChange }: { draft: GrantScenario; onChange: (draft: Scenario) => void }) {
  const { vesting } = draft;
  const { months, every, cliff } = vesting;
  const { after, payouts } = getGrantOutcome(draft);
  const set = (patch: Partial<Vesting>) => onChange({ ...draft, vesting: withSchedule(vesting, patch) });
  return (
    <div className={SPLIT}>
      <div className={SPLIT_FIGURE}>
        <BigMoney value={after / Math.max(1, months / 12)} share={16} />
        <p className="mt-2 text-balance text-base tabular-nums text-muted-foreground sm:text-xl beside:mt-1 beside:text-lg snug:mt-0 snug:text-sm squat:mt-1 squat:text-sm">
          a year after tax, in {payouts.length} {payouts.length === 1 ? "part" : "parts"}
        </p>
      </div>
      <div className={cn(SPLIT_CONTROLS, "space-y-3 sm:space-y-4 beside:space-y-2 snug:space-y-1.5 squat:space-y-1")}>
        <Chips
          label="Over"
          value={months}
          options={[...new Set([...VEST_LENGTHS, months])]
            .sort((a, b) => a - b)
            .map((value) => ({ value, label: describeMonths(value).replace(/ years?/, " yr").replace(/ months?/, " mo") }))}
          onChange={(next) => set({ months: next })}
        />
        <Chips
          label="How often"
          value={every}
          options={[
            { value: 1, label: "Monthly" },
            { value: 3, label: "Quarterly" },
            { value: 12, label: "Yearly" },
            ...([1, 3, 12].includes(every) ? [] : [{ value: every, label: `Every ${describeMonths(every)}` }]),
          ]}
          onChange={(next) => set({ every: next })}
        />
        <Chips
          label="First shares"
          value={cliff}
          options={[
            { value: 0, label: "No cliff" },
            { value: 12, label: "1 year cliff" },
            ...([0, 12].includes(cliff) ? [] : [{ value: cliff, label: `${describeMonths(cliff)} cliff` }]),
          ]}
          onChange={(next) => set({ cliff: next })}
        />
      </div>
    </div>
  );
}

/** Figure above controls, or beside them on a short window. */
const SPLIT = "flex w-full flex-1 flex-col items-center gap-4 sm:gap-6 snug:gap-2 beside:flex-row beside:gap-8";
const SPLIT_FIGURE = "flex w-full min-w-0 flex-1 flex-col items-center justify-center";
const SPLIT_CONTROLS = "w-full max-w-2xl shrink-0 beside:min-w-0 beside:max-w-none beside:flex-1";

function LoanStep({
  draft,
  loan,
  color,
  onChange,
}: {
  draft: PurchaseScenario;
  loan: ScenarioLoan;
  color: string;
  onChange: (draft: PurchaseScenario) => void;
}) {
  const isHome = draft.kind === "home";
  const { payment, interest } = summarizeLoan(draft, loan);
  const setLoan = (patch: Partial<ScenarioLoan>) => onChange({ ...draft, loan: { ...loan, ...patch } });
  const { price } = draft;
  const offered = price < 10_000 ? [6, 12, 24, 36] : [36, 48, 60, 84];
  return (
    <div className={SPLIT}>
      <div className={SPLIT_FIGURE}>
        <BigMoney value={payment} share={18} />
        <p className="mt-3 text-balance text-base tabular-nums text-muted-foreground sm:text-xl beside:mt-1 beside:text-lg snug:mt-1 snug:text-sm squat:mt-1 squat:text-sm">
          a month, with {formatWholeMoney(interest)} of interest in all
        </p>
      </div>
      <div className={cn(SPLIT_CONTROLS, "space-y-3 text-base sm:text-lg snug:space-y-1 snug:text-sm squat:space-y-1 squat:text-sm")}>
        <Dial
          label="Down payment"
          shown={`${formatWholeMoney(loan.downPayment)} (${formatPercent((loan.downPayment / price) * 100)})`}
          value={loan.downPayment}
          max={price}
          step={price >= 100_000 ? 5_000 : price >= 10_000 ? 500 : price >= 1_000 ? 50 : 5}
          color={color}
          onChange={(downPayment) => setLoan({ downPayment })}
        />
        <Dial
          label="Interest rate"
          shown={`${loan.annualRate}%`}
          value={loan.annualRate}
          max={isHome ? 12 : 30}
          step={isHome ? 0.05 : 0.25}
          color={color}
          onChange={(annualRate) => setLoan({ annualRate: Math.round(annualRate * 100) / 100 })}
        />
        <Chips
          label={isHome ? "Amortization" : "Paid off over"}
          value={loan.months}
          options={lengthOptions(isHome, loan.months)
            .filter(({ value }) => isHome || value === loan.months || offered.includes(value))
            .map((option) => ({ ...option, label: option.label.replace(" months", " mo").replace(/ years?/, " yr") }))}
          onChange={(months) => setLoan({ months })}
        />
      </div>
    </div>
  );
}

function LivingStep({
  draft,
  color,
  onChange,
}: {
  draft: PurchaseScenario;
  color: string;
  onChange: (draft: PurchaseScenario) => void;
}) {
  const saved = draft.monthlySavings ?? 0;
  const costs = draft.monthlyCosts ?? 0;
  const [max] = useState(() => ({ saved: roomyMax(saved, 4_000), costs: roomyMax(costs, 2_000) }));
  const payment = draft.loan ? summarizeLoan(draft, draft.loan).payment : 0;
  const change = payment + costs - saved;
  return (
    <div className={SPLIT}>
      <div className={SPLIT_FIGURE}>
        <BigMoney value={Math.abs(change)} />
        <p className="mt-3 text-balance text-base text-muted-foreground sm:text-xl beside:mt-1 beside:text-lg snug:mt-1 snug:text-sm squat:mt-1 squat:text-sm">
          {change >= 0 ? "more" : "less"} a month than you pay now
        </p>
      </div>
      <div className={cn(SPLIT_CONTROLS, "space-y-4 text-base sm:text-lg snug:space-y-1 snug:text-sm squat:space-y-1 squat:text-sm")}>
        <Dial
          label="Rent you’d stop paying"
          shown={formatWholeMoney(saved)}
          value={saved}
          max={max.saved}
          step={50}
          color={color}
          onChange={(monthlySavings) => onChange({ ...draft, monthlySavings })}
        />
        <Dial
          label="Property tax and upkeep"
          shown={formatWholeMoney(costs)}
          value={costs}
          max={max.costs}
          step={25}
          color={color}
          onChange={(monthlyCosts) => onChange({ ...draft, monthlyCosts })}
        />
      </div>
    </div>
  );
}

const WHEN_OPTIONS = [
  { value: 1, label: "Next month" },
  { value: 3, label: "3 months" },
  { value: 6, label: "6 months" },
  { value: 12, label: "1 year" },
  { value: 24, label: "2 years" },
  { value: 60, label: "5 years" },
];

/** Laid over the date, so a tap on it opens the device's own picker. */
const PICKER = "absolute inset-0 size-full cursor-pointer touch-manipulation appearance-none text-base opacity-0";

function DatePart({ text, className, children }: { text: string; className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "relative flex min-h-11 items-center gap-[0.1em] rounded-[0.35em] bg-foreground/[0.06] px-[0.18em] pb-[0.12em] pt-[0.06em] backdrop-blur-sm transition-colors duration-150 hover:bg-foreground/[0.1] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
        className,
      )}
    >
      <span aria-live="polite">
        <motion.span
          key={text}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          className="block"
        >
          {text}
        </motion.span>
      </span>
      <ChevronDown aria-hidden="true" className="size-[max(1rem,0.35em)] shrink-0 translate-y-[0.06em] text-muted-foreground" />
      {children}
    </div>
  );
}

function WhenStep({
  draft,
  assumptions,
  onChange,
}: {
  draft: Scenario;
  assumptions: Omit<SimulationInput, "scenarios">;
  onChange: (draft: Scenario) => void;
}) {
  const { thisMonth } = assumptions;
  const since = Math.max(1, monthsBetween(thisMonth, draft.startMonth));
  const [year, month] = addMonths(thisMonth, since).split("-").map(Number);
  const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long" }).format(new Date(year, month - 1, 1));
  const part = {
    value: addMonths(thisMonth, since),
    earliest: addMonths(thisMonth, 1),
    onChange: (startMonth: string) => onChange({ ...draft, startMonth }),
  };
  const setSince = (next: number) => onChange({ ...draft, startMonth: addMonths(thisMonth, next) });

  const worth = useMemo(
    () => getMoneyBy(since, assumptions),
    [assumptions, since],
  );
  const needed = !isPurchase(draft) ? 0 : draft.loan ? draft.loan.downPayment : draft.price;
  const short = needed - worth;

  return (
    <>
      <div className="flex w-full flex-1 items-center justify-between gap-1">
        <IconButton label="A month earlier" disabled={since <= 1} className="disabled:opacity-25" onClick={() => setSince(since - 1)}>
          <ChevronLeft className="size-7" />
        </IconButton>
        <div className="flex min-w-0 flex-1 flex-col items-center gap-2 squat:gap-0.5 text-[clamp(2.25rem,min(10.8vw,17svh),10rem)] font-semibold leading-none tracking-tight">
          <DatePart text={monthLabel}>
            <MonthSelect {...part} aria-label="Month" className={PICKER} />
          </DatePart>
          <DatePart text={String(year)} className="text-[0.5em] tabular-nums text-muted-foreground">
            <YearSelect {...part} aria-label="Year" className={PICKER} />
          </DatePart>
        </div>
        <IconButton label="A month later" onClick={() => setSince(since + 1)}>
          <ChevronRight className="size-7" />
        </IconButton>
      </div>
      {needed > 0 && (
        <p className="min-h-10 max-w-md shrink-0 text-balance text-base tabular-nums text-muted-foreground sm:text-xl beside:min-h-0 beside:max-w-none snug:text-sm squat:text-sm">
          You’d have about {formatWholeMoney(worth)} by then
          {short > 0.5 && (
            <span className="text-negative">, {formatWholeMoney(short)} short of what you’d pay up front</span>
          )}
          .
        </p>
      )}
      <Chips label="Quick picks" value={since} options={WHEN_OPTIONS} onChange={setSince} />
    </>
  );
}

/** About 200 stops along a slider, on round numbers. */
function stepFor(max: number): number {
  return 10 ** Math.floor(Math.log10(max / 100));
}

function ResultStep({
  draft,
  color,
  assumptions,
  leftNow,
  onChange,
}: {
  draft: Scenario;
  color: string;
  assumptions: Omit<SimulationInput, "scenarios">;
  leftNow: number;
  onChange: (draft: Scenario) => void;
}) {
  // Counts up from nothing as it arrives
  const [isShown, setIsShown] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setIsShown(true), 380);
    return () => window.clearTimeout(timer);
  }, []);

  const [dialMax] = useState(() => roomyMax(getAmount(draft), 1));
  const { months, thisMonth } = assumptions;
  const result = useMemo(() => simulate({ ...assumptions, scenarios: [draft] }), [assumptions, draft]);
  const offer = getWait(draft, leftNow, assumptions);
  const answer = getAnswer([draft], leftNow, result.monthlyChange);
  const values = isShown ? result.values : result.baseline;
  const leftThen = leftNow + result.monthlyChange;
  const isCost = draft.kind === "purchase";
  // The one figure nobody knows yet, so it can be played with right here
  const dial =
    draft.kind === "pay"
      ? { label: "What if it were", value: draft.gross, step: 500, format: formatWholeMoney }
      : draft.kind === "shares"
        ? { label: "What if they reached", value: draft.price, step: stepFor(dialMax), format: formatPrice }
        : draft.kind === "grant"
          ? {
              label: "What if a share were worth",
              value: draft.vesting.price,
              step: stepFor(dialMax),
              format: (price: number) => formatSharePrice({ ...draft.vesting, price }),
            }
          : null;

  return (
    <div className={SPLIT}>
      <div className={SPLIT_FIGURE}>
        <p className="text-base text-muted-foreground sm:text-xl snug:text-sm squat:text-base">{answer.label}</p>
        <div className={cn("mt-3 snug:mt-1 squat:mt-1", answer.isShort && "text-negative")}>
          <BigMoney value={isShown ? answer.amount : 0} share={offer || dial ? 14 : 17} />
        </div>
        <motion.p
          className="mt-1 text-balance text-lg font-medium sm:text-3xl beside:text-xl snug:text-base squat:text-base"
          initial={false}
          animate={{ opacity: isShown ? 1 : 0, y: isShown ? 0 : 8 }}
          transition={{ duration: 0.25, ease: EASE_OUT }}
        >
          {answer.detail}
        </motion.p>
      </div>
      {offer && isPurchase(draft) ? (
        <div className={cn(SPLIT_CONTROLS, "max-sm:[&_[data-aside]]:hidden squat:[&_[data-aside]]:hidden")}>
          <WaysToBuy
            {...offer}
            scenario={draft}
            leftNow={leftNow}
            thisMonth={thisMonth}
            color={color}
            onChoose={onChange}
          />
        </div>
      ) : (
        <div className={cn(SPLIT_CONTROLS, "max-w-none space-y-4 text-left sm:space-y-6 snug:space-y-2 squat:space-y-2")}>
        <div>
          <LabChart
            isBrief
            chartClassName={cn(
              "beside:h-[clamp(5.5rem,30dvh,15rem)] snug:h-[4.5rem] squat:h-[4.5rem]",
              dial ? "h-[clamp(5rem,11dvh,15rem)]" : "h-[clamp(5.5rem,18dvh,15rem)]",
            )}
            values={values}
            baseline={result.baseline}
            thisMonth={thisMonth}
            color={color}
            without="it"
          />
          <div className="pl-12">
            <MonthAxis months={months} thisMonth={thisMonth} start="Today" />
          </div>
        </div>
      {!dial && (
      <dl className="grid w-full shrink-0 auto-cols-auto grid-flow-col justify-between gap-3">
        {isCost && result.monthlyChange < -0.5 && (
          <Fact label={leftThen < 0 ? "Short a month" : "Left a month"} isBad={leftThen < 0} value={Math.abs(leftThen)} />
        )}
        {isPurchase(draft) && draft.loan && <Fact label="Payment a month" value={result.loanPayments} />}
        {draft.kind === "home" && <Fact label="Interest" value={result.interest} />}
        {draft.kind === "cash" && draft.repeats === "monthly" && <Fact label="A year" value={Math.abs(draft.amount) * 12} />}
      </dl>
      )}
      {dial && (
        <div className="text-sm sm:text-lg">
          <Dial
            label={dial.label}
            shown={dial.format(dial.value)}
            value={dial.value}
            min={dial.step}
            max={dialMax}
            step={dial.step}
            color={color}
            onChange={(value) => onChange(withAmount(draft, value, false))}
          />
        </div>
      )}
        </div>
      )}
    </div>
  );
}

function Fact({ label, value, isBad }: { label: string; value: number; isBad?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground sm:text-base beside:text-sm">{label}</dt>
      <dd
        className={cn(
          "mt-1 text-xl font-semibold tabular-nums tracking-tight sm:text-4xl beside:text-[clamp(1.25rem,2.8vw,2.25rem)]",
          isBad && "text-negative",
        )}
      >
        <Money whole value={value} />
      </dd>
    </div>
  );
}
