"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, ChevronLeft, ChevronRight, X } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { BigAmount, BigText, Chips, Dial, widthInEms } from "@/components/dashboard/lab-flow-inputs";
import { roomyMax } from "@/components/dashboard/lab-fields";
import { EASE_OUT, Verdict } from "@/components/dashboard/lab-visuals";
import { Money } from "@/components/dashboard/money";
import { lengthOptions } from "@/components/dashboard/scenario-editor";
import { Segmented } from "@/components/dashboard/segmented";
import { ValueChart } from "@/components/dashboard/value-chart";
import {
  addMonths,
  DEFAULT_LOAN,
  getStart,
  hasAmount,
  monthsBetween,
  simulate,
  summarizeLoan,
  type ScenarioTemplate,
  type SimulationInput,
} from "@/lib/lab";
import { useVisibleArea } from "@/lib/use-visible-area";
import { cn, formatPercent, formatWholeMoney } from "@/lib/utils";
import type { PurchaseScenario, Scenario, ScenarioLoan } from "@/types/budget";

type Step = "name" | "amount" | "pay" | "loan" | "living" | "when" | "result";

function getSteps(template: ScenarioTemplate, draft: Scenario): Step[] {
  const loan: Step[] = draft.kind !== "cash" && draft.loan ? ["loan"] : [];
  switch (template) {
    case "purchase":
      return ["name", "amount", "pay", ...loan, "when", "result"];
    case "car":
      return ["amount", "pay", ...loan, "when", "result"];
    case "home":
      return ["amount", "loan", "living", "when", "result"];
    case "pay":
      return ["amount", "when", "result"];
    case "monthly":
      return ["name", "amount", "when", "result"];
  }
}

const NAME_IDEAS: Partial<Record<ScenarioTemplate, string[]>> = {
  purchase: ["Mattress", "Laptop", "Trip", "E-bike"],
  monthly: ["Bigger apartment", "Daycare", "Gym", "Car insurance"],
};

function getQuestion(step: Step, template: ScenarioTemplate, draft: Scenario): string {
  const name = draft.label.trim();
  switch (step) {
    case "name":
      return template === "monthly" ? "What’s the new cost?" : "What do you want to buy?";
    case "amount":
      if (template === "pay") return "How much would your pay change each month?";
      if (template === "monthly") return `How much is ${name || "it"} a month?`;
      if (template === "home") return "What would the home cost?";
      if (template === "car") return "What would the car cost?";
      return `How much is ${name ? `the ${name}` : "it"}?`;
    case "pay":
      return "How would you pay?";
    case "loan":
      return template === "home" ? "Your mortgage payment" : "Your loan payment";
    case "living":
      return "Next to what you pay now";
    case "when":
      return template === "pay" || template === "monthly" ? "When would it start?" : "When?";
    case "result":
      return "The result";
  }
}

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
  /** A starting point, with the usual figures filled in. */
  initial: Scenario;
  color: string;
  /** What was tapped. The screen grows out of it. */
  origin: Box;
  assumptions: Omit<SimulationInput, "scenarios">;
  income: number;
  leftNow: number;
  /** Saves it and says where it landed, so the screen can shrink into it. */
  onSave: (scenario: Scenario) => Box | null;
  onClosed: () => void;
  /** Once the page behind can take focus again. */
  onReturnFocus: () => void;
}

/** The first time through a decision: one big question at a time. */
export function LabFlow({
  template,
  initial,
  color,
  origin,
  assumptions,
  income,
  leftNow,
  onSave,
  onClosed,
  onReturnFocus,
}: LabFlowProps) {
  const reduceMotion = useReducedMotion();
  const visible = useVisibleArea();
  const [draft, setDraft] = useState(initial);
  const [step, setStep] = useState<Step>(() => getSteps(template, initial)[0]);
  const [direction, setDirection] = useState(1);
  const [leavingTo, setLeavingTo] = useState<Box | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const steps = getSteps(template, draft);
  const index = steps.indexOf(step);
  const isLeaving = leavingTo !== null;
  const canContinue = step !== "amount" || hasAmount(draft);

  const goTo = (next: number, from = steps) => {
    setDirection(next > from.indexOf(step) ? 1 : -1);
    setStep(from[next]);
  };
  const save = () => {
    if (isLeaving) return;
    let landed: Box | null = null;
    flushSync(() => {
      landed = onSave(draft);
    });
    setLeavingTo(landed ?? origin);
  };
  const next = () => {
    if (!canContinue) return;
    if (step === "result") save();
    else goTo(index + 1);
  };

  // Screens without a field of their own hand focus to their question.
  useEffect(() => {
    if (step === "name" || step === "amount") return;
    contentRef.current
      ?.querySelector<HTMLElement>(`[data-step="${step}"] [data-question]`)
      ?.focus({ preventScroll: true });
  }, [step]);

  const purchase = draft.kind === "cash" ? null : draft;

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && !isLeaving && setLeavingTo(origin)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          asChild
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onReturnFocus();
          }}
          onInteractOutside={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            const isButton = (event.target as HTMLElement).closest("button, [role=slider]");
            if (event.key !== "Enter" || isButton || event.nativeEvent.isComposing) return;
            event.preventDefault();
            next();
          }}
        >
          <motion.div
            ref={contentRef}
            // Clipped, not hidden: focusing a field as it slides in must not scroll this
            className="fixed inset-0 z-[70] overflow-clip bg-background text-foreground outline-none"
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
            <Glow color={color} step={index} />
            <motion.div
              className="absolute inset-x-0 mx-auto flex max-w-5xl flex-col px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-8 sm:pb-8"
              style={visible ? { top: visible.top, height: visible.height } : { top: 0, bottom: 0 }}
              animate={{ opacity: isLeaving ? 0 : 1 }}
              transition={{ duration: 0.14 }}
            >
              <header className="flex h-11 shrink-0 items-center gap-3">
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
                    className="absolute inset-0 flex flex-col items-center gap-4 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-4 text-center sm:gap-5 sm:py-4"
                  >
                    <DialogPrimitive.Title asChild>
                      <h2
                        data-question=""
                        tabIndex={-1}
                        className={cn(
                          "shrink-0 text-balance text-xl font-medium outline-none sm:text-3xl",
                          step === "result" && "sr-only",
                        )}
                      >
                        {getQuestion(step, template, draft)}
                      </h2>
                    </DialogPrimitive.Title>

                    {step === "name" && (
                      <>
                        <div className="flex w-full flex-1 items-center">
                          <BigText
                            label="Name"
                            value={draft.label}
                            placeholder={NAME_IDEAS[template]?.[0] ?? "Name"}
                            color={color}
                            onChange={(label) => setDraft({ ...draft, label })}
                          />
                        </div>
                        <Chips
                          label="Ideas"
                          options={(NAME_IDEAS[template] ?? []).map((idea) => ({ value: idea, label: idea }))}
                          onChange={(label) => {
                            setDraft({ ...draft, label });
                            goTo(index + 1);
                          }}
                        />
                      </>
                    )}

                    {step === "amount" && (
                      <AmountStep
                        template={template}
                        draft={draft}
                        color={color}
                        income={income}
                        leftNow={leftNow}
                        onChange={setDraft}
                      />
                    )}

                    {step === "pay" && purchase && (
                      <PayStep
                        draft={purchase}
                        initialLoan={initial.kind === "cash" ? undefined : initial.loan}
                        color={color}
                        onChoose={(chosen) => {
                          setDraft(chosen);
                          goTo(index + 1, getSteps(template, chosen));
                        }}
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
                      <ResultStep draft={draft} assumptions={assumptions} leftNow={leftNow} />
                    )}
                  </motion.section>
                </AnimatePresence>
              </div>

              {step !== "pay" && (
                <button
                  type="button"
                  disabled={!canContinue}
                  onClick={next}
                  className="mx-auto mt-2 h-14 w-full max-w-sm shrink-0 touch-manipulation rounded-2xl bg-foreground text-base font-semibold text-background outline-none transition-[opacity,transform] duration-150 active:scale-[0.98] disabled:opacity-25 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  {step === "result"
                    ? "Save to Lab"
                    : index === steps.length - 2
                      ? "See what happens"
                      : step === "name" && !draft.label.trim()
                        ? "Skip"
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

/** Light in the scenario's colour that drifts along with the questions. */
function Glow({ color, step }: { color: string; step: number }) {
  return (
    <motion.div
      aria-hidden="true"
      className="pointer-events-none absolute -inset-x-1/4 -top-1/3 h-full"
      style={{
        background: `radial-gradient(closest-side, color-mix(in oklab, ${color} 26%, transparent), transparent)`,
      }}
      initial={false}
      animate={{ x: `${step % 2 === 0 ? -14 : 14}%`, y: `${step * 5}%` }}
      transition={{ duration: 0.9, ease: EASE_OUT }}
    />
  );
}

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
function BigMoney({ value, max = 9, share = 20 }: { value: number; max?: number; share?: number }) {
  const width = widthInEms(formatWholeMoney(value));
  return (
    <Money
      whole
      value={value}
      className="display-number block font-semibold transition-[font-size] duration-200"
      style={{ fontSize: `min(${max}rem, ${(86 / width).toFixed(1)}vw, ${share}dvh)` }}
    />
  );
}

function describeAmount(draft: Scenario, template: ScenarioTemplate, income: number, leftNow: number) {
  const amount = draft.kind === "cash" ? Math.abs(draft.amount) : draft.price;
  if (amount === 0) return "";
  if (template === "pay") {
    return income > 0 ? `${formatPercent((amount / income) * 100)} of what you bring in` : "";
  }
  if (template === "monthly") return `${formatWholeMoney(amount * 12)} a year`;
  const months = leftNow > 0 ? amount / leftNow : Infinity;
  if (months < 1) return "Less than you have left over in a month";
  if (months <= 24) {
    const rounded = Math.round(months);
    return `About ${rounded} ${rounded === 1 ? "month" : "months"} of what you have left over`;
  }
  const years = income > 0 ? amount / (income * 12) : 0;
  return years > 0 ? `${Number(years.toFixed(1))}× what you bring in a year` : "";
}

function AmountStep({
  template,
  draft,
  color,
  income,
  leftNow,
  onChange,
}: {
  template: ScenarioTemplate;
  draft: Scenario;
  color: string;
  income: number;
  leftNow: number;
  onChange: (draft: Scenario) => void;
}) {
  const isMore = draft.kind === "cash" && draft.amount > 0;
  // A new price keeps the same share down, however it's typed.
  const [downShare] = useState(() =>
    draft.kind !== "cash" && draft.loan && draft.price > 0 ? draft.loan.downPayment / draft.price : 0,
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
      <BigAmount
        label="Amount"
        value={draft.kind === "cash" ? Math.abs(draft.amount) : draft.price}
        color={color}
        onChange={(value) => {
          if (draft.kind === "cash") return onChange({ ...draft, amount: isMore ? value : -value });
          onChange({
            ...draft,
            price: value,
            ...(draft.loan && {
              loan: { ...draft.loan, downPayment: Math.round(value * downShare) },
            }),
          });
        }}
      />
      <p className="min-h-6 shrink-0 text-sm tabular-nums text-muted-foreground sm:text-lg">
        {describeAmount(draft, template, income, leftNow)}
      </p>
    </>
  );
}

function PayStep({
  draft,
  initialLoan,
  color,
  onChoose,
}: {
  draft: PurchaseScenario;
  initialLoan?: ScenarioLoan;
  color: string;
  onChoose: (draft: PurchaseScenario) => void;
}) {
  const loan = draft.loan ?? {
    ...(initialLoan ?? DEFAULT_LOAN),
    downPayment: initialLoan ? Math.round(draft.price / 7) : 0,
  };
  const { payment, interest } = summarizeLoan(draft, loan);
  const options = [
    {
      title: "Pay in full",
      figure: formatWholeMoney(draft.price),
      detail: "All at once, no interest",
      chosen: { ...draft, loan: undefined },
    },
    {
      title: "Finance it",
      figure: `${formatWholeMoney(payment)}/mo`,
      detail: `${loan.months} months at ${loan.annualRate}%, ${formatWholeMoney(interest)} interest. You can change this next.`,
      chosen: { ...draft, loan },
    },
  ];
  return (
    <div className="grid w-full flex-1 gap-3 sm:max-h-96 sm:grid-cols-2 sm:gap-4">
      {options.map(({ title, figure, detail, chosen }, index) => (
        <motion.button
          key={title}
          type="button"
          onClick={() => onChoose(chosen)}
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          whileTap={{ scale: 0.98 }}
          transition={{ duration: 0.35, ease: EASE_OUT, delay: 0.05 + index * 0.05 }}
          className="flex min-h-36 min-w-0 flex-col items-start justify-end rounded-3xl border border-border bg-card/70 p-5 text-left outline-none transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring sm:p-7"
        >
          <span className="text-base font-medium" style={{ color }}>
            {title}
          </span>
          <span
            className="display-number mt-2 max-w-full whitespace-nowrap font-semibold"
            style={{ fontSize: `clamp(2rem, ${(68 / widthInEms(figure)).toFixed(1)}vw, 3.75rem)` }}
          >
            {figure}
          </span>
          <span className="mt-3 text-sm text-muted-foreground">{detail}</span>
        </motion.button>
      ))}
    </div>
  );
}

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
  return (
    <>
      <div className="flex flex-1 flex-col items-center justify-center">
        <BigMoney value={payment} />
        <p className="mt-3 text-sm tabular-nums text-muted-foreground sm:text-lg">
          a month, with {formatWholeMoney(interest)} of interest in all
        </p>
      </div>
      <div className="w-full max-w-xl shrink-0 space-y-3 text-sm sm:text-base">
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
            .filter(({ value }) => isHome || value === loan.months || ![3, 72, 96].includes(value))
            .map((option) => ({ ...option, label: option.label.replace(" months", " mo").replace(/ years?/, " yr") }))}
          onChange={(months) => setLoan({ months })}
        />
      </div>
    </>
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
    <>
      <div className="flex flex-1 flex-col items-center justify-center">
        <BigMoney value={Math.abs(change)} />
        <p className="mt-3 text-sm text-muted-foreground sm:text-lg">
          {change >= 0 ? "more" : "less"} a month than you pay now
        </p>
      </div>
      <div className="w-full max-w-xl shrink-0 space-y-4 text-sm sm:text-base">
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
    </>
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
  const [year, month] = draft.startMonth.split("-").map(Number);
  const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long" }).format(new Date(year, month - 1, 1));
  const setSince = (next: number) => onChange({ ...draft, startMonth: addMonths(thisMonth, next) });

  const worth = useMemo(
    () => simulate({ ...assumptions, owedAt: undefined, months: since, scenarios: [] }).baseline[since],
    [assumptions, since],
  );
  const needed = draft.kind === "cash" ? 0 : draft.loan ? draft.loan.downPayment : draft.price;
  const short = needed - worth;

  return (
    <>
      <div className="flex w-full flex-1 items-center justify-between gap-1">
        <IconButton label="A month earlier" disabled={since <= 1} className="disabled:opacity-25" onClick={() => setSince(since - 1)}>
          <ChevronLeft className="size-7" />
        </IconButton>
        <div className="min-w-0 flex-1" aria-live="polite">
          <motion.p
            key={draft.startMonth}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: EASE_OUT }}
            className="text-[clamp(2.5rem,13.5vw,8rem)] font-semibold leading-none tracking-tight"
          >
            {monthLabel}
            <span className="mt-2 block text-[0.5em] tabular-nums text-muted-foreground">{year}</span>
          </motion.p>
        </div>
        <IconButton label="A month later" onClick={() => setSince(since + 1)}>
          <ChevronRight className="size-7" />
        </IconButton>
      </div>
      {needed > 0 && (
        <p className="min-h-10 max-w-md shrink-0 text-balance text-sm tabular-nums text-muted-foreground sm:text-lg">
          On your current plan you’d have {formatWholeMoney(worth)} by then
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

function ResultStep({
  draft,
  assumptions,
  leftNow,
}: {
  draft: Scenario;
  assumptions: Omit<SimulationInput, "scenarios">;
  leftNow: number;
}) {
  // Opens on the current plan, then bends away from it.
  const [isShown, setIsShown] = useState(false);
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setIsShown(true), 380);
    return () => window.clearTimeout(timer);
  }, []);

  const { months, thisMonth } = assumptions;
  const result = useMemo(() => simulate({ ...assumptions, scenarios: [draft] }), [assumptions, draft]);
  const values = isShown ? result.values : result.baseline;
  const at = scrubbed ?? months;
  const difference = values[at] - result.baseline[at];
  const leftThen = leftNow + (isShown ? result.monthlyChange : 0);
  const starts = getStart(draft, thisMonth);
  const onDate = (month: number) =>
    new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(
      new Date(Number(thisMonth.slice(0, 4)), Number(thisMonth.slice(5)) - 1 + month, 1),
    );

  return (
    <>
      <div className="flex w-full flex-1 flex-col items-center justify-center">
        <p className="text-base text-muted-foreground sm:text-xl">By {onDate(at)} you’d be</p>
        <div className="mt-3">
          <BigMoney value={Math.abs(difference)} max={12} share={16} />
        </div>
        <Verdict difference={difference} className="mt-1 text-2xl sm:text-4xl" />
      </div>
      <ValueChart
        className="h-[clamp(6rem,20dvh,15rem)] w-full shrink-0"
        label="Net worth with this change"
        values={values}
        baseline={result.baseline}
        baselineLabel="Current plan"
        showsGap
        color="var(--foreground)"
        onScrub={setScrubbed}
        describe={(month) =>
          `${onDate(month)}: ${formatWholeMoney(values[month])}, or ${formatWholeMoney(result.baseline[month])} on your current plan`
        }
      />
      <dl className="grid w-full shrink-0 auto-cols-fr grid-flow-col gap-2 text-left">
        {starts < months && Math.round(result.monthlyChange) !== 0 && (
          <Fact label={leftThen < 0 ? "Short a month" : "Left a month"} isBad={leftThen < 0} value={Math.abs(leftThen)} />
        )}
        {result.interest > 0.5 && <Fact label="Interest" value={result.interest} />}
        {result.opportunityCost > 0.5 && <Fact label="Opportunity cost" value={result.opportunityCost} />}
      </dl>
    </>
  );
}

function Fact({ label, value, isBad }: { label: string; value: number; isBad?: boolean }) {
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-card/70 p-3 sm:p-4">
      <dt className="text-xs text-muted-foreground sm:text-sm">{label}</dt>
      <dd className={cn("mt-1 text-lg font-semibold tabular-nums tracking-tight sm:text-2xl", isBad && "text-negative")}>
        <Money whole value={value} />
      </dd>
    </div>
  );
}
