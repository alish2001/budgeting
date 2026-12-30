"use client";

import { NumberField, SelectField } from "@/components/dashboard/lab-fields";
import { describeMonths, USUAL_USD_RATE, VEST_EVERY } from "@/lib/stock";
import type { Vesting } from "@/types/budget";

type VestingPatch = Partial<Vesting>;

const LENGTHS = [12, 24, 36, 48, 60];
const CLIFFS = [0, 3, 6, 12];

/** The usual choices, and whatever it's set to already. */
function withCurrent(choices: number[], current: number): number[] {
  return [...new Set([...choices, current])].sort((a, b) => a - b);
}

/** Keeps a schedule possible: nothing waits longer than the whole of it. */
export function withSchedule<Grant extends Vesting>(grant: Grant, patch: VestingPatch): Grant {
  const next = { ...grant, ...patch };
  return { ...next, every: Math.min(next.every, next.months), cliff: Math.min(next.cliff, next.months) };
}

export function PriceFields({
  value,
  label = "Share price today",
  children,
  onChange,
}: {
  value: Pick<Vesting, "price" | "currency" | "rate">;
  label?: string;
  /** About the price, right under it. */
  children?: React.ReactNode;
  onChange: (patch: VestingPatch) => void;
}) {
  return (
    <>
      <NumberField label={label} value={value.price} placeholder="$0" onChange={(price) => onChange({ price })} />
      <SelectField
        label="In"
        value={value.currency}
        options={[
          { value: "CAD", label: "Canadian dollars" },
          { value: "USD", label: "US dollars" },
        ]}
        onChange={(currency) => onChange({ currency, rate: currency === "USD" ? (value.rate ?? USUAL_USD_RATE) : undefined })}
      />
      {children}
      {value.currency === "USD" && (
        <NumberField
          label="One US dollar in Canadian"
          value={value.rate ?? USUAL_USD_RATE}
          className="col-span-2"
          onChange={(rate) => rate > 0 && onChange({ rate })}
        />
      )}
    </>
  );
}

export function ScheduleFields({
  value,
  children,
  onChange,
}: {
  value: Pick<Vesting, "months" | "every" | "cliff">;
  children?: React.ReactNode;
  onChange: (patch: VestingPatch) => void;
}) {
  const { months, every, cliff } = value;
  return (
    <>
      <SelectField
        label="Vests over"
        value={months}
        options={withCurrent(LENGTHS, months).map((value) => ({ value, label: describeMonths(value) }))}
        onChange={(next) => onChange({ months: next })}
      />
      <SelectField
        label="How often"
        value={every}
        options={withCurrent(VEST_EVERY.map(({ value }) => value), every)
          .filter((value) => value <= months)
          .map((value) => ({
            value,
            label: VEST_EVERY.find((one) => one.value === value)?.label ?? `Every ${describeMonths(value)}`,
          }))}
        onChange={(next) => onChange({ every: next })}
      />
      <SelectField
        label="First shares"
        value={cliff}
        options={withCurrent([...CLIFFS.filter((value) => value < months), months], cliff).map((value) => ({
          value,
          label: value === 0 ? "No cliff" : value === months ? "All at the end" : `After ${describeMonths(value)}`,
        }))}
        onChange={(next) => onChange({ cliff: next })}
      />
      {children}
    </>
  );
}
