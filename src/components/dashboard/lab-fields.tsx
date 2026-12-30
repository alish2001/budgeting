"use client";

import { useId, useState } from "react";
import { Slider } from "@/components/ui/slider";
import { addMonths, monthsBetween } from "@/lib/lab";
import { parseAmount } from "@/lib/money-input";
import { cn, formatMoney } from "@/lib/utils";

const FIELD_CLASS =
  "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base text-foreground outline-none transition-shadow focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 md:text-sm pointer-coarse:h-11";

export function Field({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={htmlFor} className="mb-1 block truncate text-xs text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <input
        id={id}
        value={value}
        autoComplete="off"
        autoCapitalize="sentences"
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        className={cn(FIELD_CLASS, "placeholder:text-muted-foreground")}
      />
    </Field>
  );
}

/** Reads sums and periods like the rest of the app: "45*12", "1200/yr". */
export function NumberField({
  label,
  value,
  unit = "money",
  allowNegative,
  placeholder,
  onChange,
  autoFocus,
  className,
}: {
  label: string;
  /** 0 shows as empty when there is a placeholder. */
  value: number;
  unit?: "money" | "percent" | "count";
  allowNegative?: boolean;
  placeholder?: string;
  /** Called with every readable amount; an emptied field counts as 0. */
  onChange: (value: number) => void;
  autoFocus?: boolean;
  className?: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);

  const parse = (text: string): number | null => {
    if (!text.trim()) return 0;
    const isNegative = allowNegative && /^\s*[-−]/.test(text);
    const parsed = parseAmount(text.replace(/^\s*[-−]/, "").replace(/%\s*$/, ""));
    return parsed === null ? null : isNegative ? -parsed : parsed;
  };
  const shown =
    value === 0 && placeholder ? "" : unit === "percent"
        ? `${value}%`
        : unit === "count"
          ? value.toLocaleString("en-US")
          : formatMoney(value);

  return (
    <Field label={label} htmlFor={id} className={className}>
      <input
        id={id}
        value={draft ?? shown}
        autoComplete="off"
        inputMode={allowNegative ? "text" : "decimal"}
        placeholder={placeholder}
        autoFocus={autoFocus}
        aria-invalid={draft !== null && parse(draft) === null}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setDraft(event.target.value);
          const parsed = parse(event.target.value);
          if (parsed !== null) onChange(parsed);
        }}
        onBlur={() => setDraft(null)}
        className={cn(
          FIELD_CLASS,
          "font-medium tabular-nums placeholder:font-normal placeholder:text-muted-foreground aria-invalid:border-negative",
        )}
      />
    </Field>
  );
}

export function SelectField<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          const option = options.find(({ value }) => String(value) === event.target.value);
          if (option) onChange(option.value);
        }}
        className={cn(FIELD_CLASS, "px-2")}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

const YEARS_AHEAD = 30;

/** Two native selects: month inputs still don't work in every browser. */
export function MonthSelect({
  value,
  earliest,
  onChange,
  ...props
}: MonthPartProps) {
  const [year, month] = value.split("-");
  return (
    <select {...props} value={month} onChange={(event) => onChange(noSooner(`${year}-${event.target.value}`, earliest))}>
      {Array.from({ length: 12 }, (_, index) => {
        const key = addMonths(`${year}-01`, index);
        return (
          <option key={index} value={key.slice(5)} disabled={monthsBetween(earliest, key) < 0}>
            {new Intl.DateTimeFormat("en-US", { month: "short" }).format(new Date(2000, index, 1))}
          </option>
        );
      })}
    </select>
  );
}

export function YearSelect({ value, earliest, onChange, ...props }: MonthPartProps) {
  const [year, month] = value.split("-");
  const firstYear = Number(earliest.slice(0, 4));
  const lastYear = Math.max(firstYear + YEARS_AHEAD, Number(year));
  return (
    <select {...props} value={year} onChange={(event) => onChange(noSooner(`${event.target.value}-${month}`, earliest))}>
      {Array.from({ length: lastYear - firstYear + 1 }, (_, index) => (
        <option key={index} value={firstYear + index}>
          {firstYear + index}
        </option>
      ))}
    </select>
  );
}

type MonthPartProps = Omit<React.ComponentProps<"select">, "value" | "onChange"> & {
  /** "YYYY-MM", as are the others. */
  value: string;
  earliest: string;
  onChange: (value: string) => void;
};

function noSooner(key: string, earliest: string): string {
  return monthsBetween(earliest, key) < 0 ? earliest : key;
}

export function MonthField({
  label,
  value,
  thisMonth,
  onChange,
}: {
  label: string;
  value: string;
  thisMonth: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const part = { value: noSooner(value, thisMonth), earliest: thisMonth, onChange };
  return (
    <Field label={label} htmlFor={id}>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-1.5">
        <MonthSelect {...part} id={id} className={cn(FIELD_CLASS, "px-2")} />
        <YearSelect {...part} aria-label={`${label}, year`} className={cn(FIELD_CLASS, "px-2 tabular-nums")} />
      </div>
    </Field>
  );
}

/** A round number comfortably above the amount, so there's room to drag. */
export function roomyMax(amount: number, atLeast: number): number {
  const goal = Math.max(atLeast, amount * 2);
  const magnitude = 10 ** Math.floor(Math.log10(goal));
  return Math.ceil(goal / magnitude) * magnitude;
}

export function AmountSlider({
  label,
  value,
  atLeast,
  color,
  onChange,
}: {
  label: string;
  value: number;
  /** The shortest range to offer, for when there's no amount yet. */
  atLeast: number;
  color: string;
  onChange: (value: number) => void;
}) {
  // Fixed while dragging, or the thumb would run away from the finger.
  const [max, setMax] = useState(() => roomyMax(value, atLeast));
  if (value > max) setMax(roomyMax(value, atLeast));
  const step = 10 ** Math.max(0, Math.floor(Math.log10(max)) - 2) * 5;

  return (
    <Slider
      className="-my-2"
      value={[value]}
      min={0}
      max={max}
      step={step}
      onValueChange={([next]) => onChange(next)}
      aria-label={label}
      style={{ "--slider-color": color } as React.CSSProperties}
    />
  );
}
