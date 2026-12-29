"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";

export const FIELD_CLASS =
  "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base text-foreground outline-none transition-shadow focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 aria-invalid:border-negative md:text-sm pointer-coarse:h-11";

/** On a phone, forms rise from the bottom and stay above the keyboard. */
export const SHEET_CLASS =
  "grid-cols-[minmax(0,1fr)] data-[keyboard=open]:gap-3 data-[keyboard=open]:py-4 max-sm:bottom-0 max-sm:top-auto max-sm:max-w-full max-sm:translate-y-[calc(var(--covered-below,0px)*-1)] max-sm:transition-[translate] motion-reduce:transition-none max-sm:rounded-b-none max-sm:rounded-t-2xl max-sm:not-data-[keyboard=open]:pb-[max(1.5rem,env(safe-area-inset-bottom))] max-sm:data-[state=closed]:slide-out-to-bottom max-sm:data-[state=open]:slide-in-from-bottom";

interface TextFieldProps extends Omit<React.ComponentProps<"input">, "onChange"> {
  label: string;
  /** Shown inside the field, after the value. */
  unit?: string;
  onChange: (value: string) => void;
}

export function TextField({ label, unit, onChange, className, ...props }: TextFieldProps) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
          className={cn(FIELD_CLASS, unit && "pr-16", className)}
          {...props}
        />
        {unit && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground"
          >
            {unit}
          </span>
        )}
      </div>
    </div>
  );
}

interface SelectFieldProps extends Omit<React.ComponentProps<"select">, "onChange"> {
  label: string;
  onChange: (value: string) => void;
}

export function SelectField({ label, onChange, children, ...props }: SelectFieldProps) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
        {label}
      </label>
      <select
        id={id}
        onChange={(event) => onChange(event.target.value)}
        className={cn(FIELD_CLASS, "truncate")}
        {...props}
      >
        {children}
      </select>
    </div>
  );
}
