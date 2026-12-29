"use client";

import { useEffect, useRef } from "react";
import { AnimatePresence } from "framer-motion";
import { ChevronDown, Trash2 } from "lucide-react";
import { AmountSlider, MonthField, NumberField, SelectField, TextField } from "@/components/dashboard/lab-fields";
import { Reveal } from "@/components/dashboard/ledger-row";
import { Segmented } from "@/components/dashboard/segmented";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { DEFAULT_LOAN, hasAmount } from "@/lib/lab";
import { formatPercent } from "@/lib/utils";
import type { CashScenario, PurchaseScenario, Scenario, ScenarioLoan } from "@/types/budget";

interface ScenarioEditorProps {
  scenario: Scenario;
  color: string;
  thisMonth: string;
  onChange: (scenario: Scenario) => void;
  onDone: () => void;
  /** Put it back the way it was. */
  onCancel: () => void;
  onRemove: () => void;
}

/** Every edit counts straight away, so the figures above follow along. */
export function ScenarioEditor({
  scenario,
  color,
  thisMonth,
  onChange,
  onDone,
  onCancel,
  onRemove,
}: ScenarioEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const name = scenario.label || "this";

  useEffect(() => {
    containerRef.current?.querySelector("input")?.focus({ preventScroll: true });
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onCancel();
    } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      if (hasAmount(scenario)) onDone();
    }
  };

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={`Edit ${name}`}
      onKeyDown={handleKeyDown}
      className="space-y-3 p-3"
    >
      {scenario.kind === "cash" ? (
        <CashFields scenario={scenario} color={color} thisMonth={thisMonth} onChange={onChange} />
      ) : (
        <PurchaseFields scenario={scenario} color={color} thisMonth={thisMonth} onChange={onChange} />
      )}
      <div className="flex items-center justify-end gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove ${name}`}
          className="text-muted-foreground hover:text-negative pointer-coarse:size-11"
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
        <Button type="button" size="sm" className="pointer-coarse:h-11 pointer-coarse:px-5" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

const PAIR = "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-3";

function CashFields({
  scenario,
  color,
  thisMonth,
  onChange,
}: {
  scenario: CashScenario;
  color: string;
  thisMonth: string;
  onChange: (scenario: Scenario) => void;
}) {
  // 0 has no sign of its own, except in JavaScript, where -0 keeps the choice
  // between money in and out while the amount is still empty.
  const isOut = scenario.amount < 0 || Object.is(scenario.amount, -0);
  const size = Math.abs(scenario.amount);

  return (
    <>
      <div className={PAIR}>
        <TextField
          label="Name"
          value={scenario.label}
          placeholder="A move, daycare…"
          onChange={(label) => onChange({ ...scenario, label })}
        />
        <NumberField
          label={scenario.repeats === "monthly" ? "Per month" : "Amount"}
          value={size}
          placeholder="$0"
          onChange={(next) => onChange({ ...scenario, amount: isOut ? -next : next })}
        />
      </div>
      <AmountSlider
        label={`${scenario.label || "Amount"} slider`}
        value={size}
        atLeast={1_000}
        color={color}
        onChange={(next) => onChange({ ...scenario, amount: isOut ? -next : next })}
      />
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-2">
        <Segmented
          label="Direction"
          size="sm"
          className="w-full"
          value={isOut ? "out" : "in"}
          options={[
            { value: "out", label: "Less money" },
            { value: "in", label: "More money" },
          ]}
          onChange={(direction) =>
            onChange({ ...scenario, amount: direction === "out" ? -size : size })
          }
        />
        <Segmented
          label="How often"
          size="sm"
          className="w-full"
          value={scenario.repeats}
          options={[
            { value: "monthly", label: "Every month" },
            { value: "once", label: "Once" },
          ]}
          onChange={(repeats) => onChange({ ...scenario, repeats })}
        />
      </div>
      <MonthField
        label={scenario.repeats === "monthly" ? "Starting" : "When"}
        value={scenario.startMonth}
        thisMonth={thisMonth}
        onChange={(startMonth) => onChange({ ...scenario, startMonth })}
      />
    </>
  );
}

const LOAN_MONTHS = [3, 6, 12, 24, 36, 48, 60, 72, 84, 96];
const MORTGAGE_MONTHS = [120, 180, 240, 300, 360];

export function lengthOptions(isHome: boolean, current: number) {
  const months = new Set(isHome ? MORTGAGE_MONTHS : LOAN_MONTHS).add(current);
  return [...months]
    .sort((a, b) => a - b)
    .map((value) => ({
      value,
      label: value < 12 || value % 12 !== 0 ? `${value} months` : `${value / 12} year${value === 12 ? "" : "s"}`,
    }));
}

function PurchaseFields({
  scenario,
  color,
  thisMonth,
  onChange,
}: {
  scenario: PurchaseScenario;
  color: string;
  thisMonth: string;
  onChange: (scenario: Scenario) => void;
}) {
  const { price, loan } = scenario;
  const isHome = scenario.kind === "home";
  // Switching to cash and back shouldn't lose the loan's details.
  const lastLoan = useRef<ScenarioLoan>(loan ?? { ...DEFAULT_LOAN, downPayment: 0 });
  const set = (patch: Partial<PurchaseScenario>) => onChange({ ...scenario, ...patch });
  const setLoan = (patch: Partial<ScenarioLoan>) => {
    lastLoan.current = { ...(loan ?? lastLoan.current), ...patch };
    set({ loan: lastLoan.current });
  };
  const downShare = loan && price > 0 ? (loan.downPayment / price) * 100 : 0;

  return (
    <>
      <div className={PAIR}>
        <TextField
          label="Name"
          value={scenario.label}
          placeholder="Mattress, laptop, trip…"
          onChange={(label) => set({ label })}
        />
        <NumberField label="Price" value={price} placeholder="$0" onChange={(next) => set({ price: next })} />
      </div>
      <AmountSlider
        label="Price slider"
        value={price}
        atLeast={isHome ? 1_000_000 : 5_000}
        color={color}
        onChange={(next) => set({ price: next })}
      />

      {!isHome && (
        <Segmented
          label="How you pay"
          size="sm"
          className="w-full"
          value={loan ? "finance" : "upfront"}
          options={[
            { value: "upfront", label: "Pay in full" },
            { value: "finance", label: "Finance it" },
          ]}
          onChange={(choice) => (choice === "finance" ? setLoan({}) : set({ loan: undefined }))}
        />
      )}

      <AnimatePresence initial={false}>
        {loan && (
          <Reveal key="loan">
            <div className={PAIR}>
              <NumberField
                label={price > 0 ? `Down payment (${formatPercent(downShare)})` : "Down payment"}
                value={loan.downPayment}
                onChange={(downPayment) => setLoan({ downPayment })}
                className="col-span-2"
              />
              <Slider
                className="col-span-2 -my-2"
                value={[Math.min(loan.downPayment, price)]}
                min={0}
                max={Math.max(price, 1)}
                step={price >= 100_000 ? 5_000 : price >= 10_000 ? 500 : price >= 1_000 ? 50 : 5}
                onValueChange={([downPayment]) => setLoan({ downPayment })}
                aria-label="Down payment slider"
                style={{ "--slider-color": color } as React.CSSProperties}
              />
              <NumberField
                label="Interest rate"
                unit="percent"
                value={loan.annualRate}
                onChange={(annualRate) => setLoan({ annualRate: Math.min(annualRate, 100) })}
              />
              <SelectField
                label={isHome ? "Amortization" : "Paid off over"}
                value={loan.months}
                options={lengthOptions(isHome, loan.months)}
                onChange={(months) => setLoan({ months })}
              />
            </div>
          </Reveal>
        )}
      </AnimatePresence>

      {isHome && (
        <div className={PAIR}>
          <NumberField
            label="Rent saved a month"
            value={scenario.monthlySavings ?? 0}
            placeholder="$0/mo"
            onChange={(monthlySavings) => set({ monthlySavings })}
          />
          <NumberField
            label="Tax and upkeep"
            value={scenario.monthlyCosts ?? 0}
            placeholder="$0/mo"
            onChange={(monthlyCosts) => set({ monthlyCosts })}
          />
        </div>
      )}

      <MonthField
        label="When"
        value={scenario.startMonth}
        thisMonth={thisMonth}
        onChange={(startMonth) => set({ startMonth })}
      />

      <details className="group/more">
        <summary className="flex h-8 w-fit cursor-pointer list-none items-center gap-1 rounded text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 [&::-webkit-details-marker]:hidden">
          More details
          <ChevronDown
            className="size-3.5 transition-transform duration-150 group-open/more:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className={`${PAIR} pt-1`}>
          {!isHome && (
            <NumberField
              label="Running costs a month"
              value={scenario.monthlyCosts ?? 0}
              placeholder="$0"
              onChange={(monthlyCosts) => set({ monthlyCosts })}
            />
          )}
          <SelectField
            label="Can you resell it?"
            value={scenario.yearlyValueChange === undefined ? "no" : "yes"}
            options={[
              { value: "no", label: "No" },
              { value: "yes", label: "Yes" },
            ]}
            onChange={(choice) =>
              set({ yearlyValueChange: choice === "no" ? undefined : isHome ? 2 : -15 })
            }
          />
          {scenario.yearlyValueChange !== undefined && (
            <NumberField
              label="Value change a year"
              unit="percent"
              allowNegative
              value={scenario.yearlyValueChange}
              onChange={(next) => set({ yearlyValueChange: Math.max(-100, Math.min(next, 30)) })}
            />
          )}
        </div>
      </details>

      {isHome && (
        <p className="text-xs text-muted-foreground">
          Interest compounds twice a year, as fixed-rate mortgages in Canada do. Closing costs such
          as land transfer tax aren’t included.
          {downShare < 20 && price > 0 &&
            " Under 20% down, Canadian lenders also charge for mortgage insurance, which isn’t included either."}
        </p>
      )}
    </>
  );
}
