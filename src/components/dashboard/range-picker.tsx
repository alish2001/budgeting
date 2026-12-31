"use client";

import { useId, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { FIELD_CLASS } from "@/components/dashboard/form-fields";
import { Button } from "@/components/ui/button";
import { localToday } from "@/lib/bank-csv";
import { ALL, describeRange, rangeBetween, readRange, RECENT, stepRange, type DateRange } from "@/lib/date-range";
import { setRange, useRange } from "@/lib/url-state";
import { cn } from "@/lib/utils";

const MONTHS = Array.from({ length: 12 }, (_, index) => {
  const date = new Date(Date.UTC(2026, index, 1));
  const name = (month: "short" | "long") => new Intl.DateTimeFormat("en-US", { month, timeZone: "UTC" }).format(date);
  return { number: String(index + 1).padStart(2, "0"), short: name("short"), long: name("long") };
});

const CHOICE_CLASS =
  "h-9 rounded-full px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30 pointer-coarse:h-11";
const getChoiceClass = (isActive: boolean) =>
  cn(CHOICE_CLASS, isActive ? "bg-primary text-primary-foreground" : "hover:bg-muted");

/** Which days to look at: a month, the last few, a year, or any two dates. Shared by every page about purchases. */
export function RangePicker({ className }: { className?: string }) {
  const range = useRange();
  const [isOpen, setIsOpen] = useState(false);
  const before = stepRange(range, -1);
  const after = stepRange(range, 1);

  const step = (label: string, to: DateRange | null, icon: React.ReactNode) => (
    <Button
      variant="ghost"
      size="icon"
      className="size-9 shrink-0 rounded-full pointer-coarse:size-11"
      aria-label={label}
      disabled={!to}
      onClick={() => to && setRange(to)}
    >
      {icon}
    </Button>
  );

  return (
    <div className={cn("inline-flex items-center rounded-full bg-muted", className)}>
      {step("Earlier", before, <ChevronLeft />)}
      <Popover.Root open={isOpen} onOpenChange={setIsOpen}>
        <Popover.Trigger
          aria-label={`Dates: ${describeRange(range)}`}
          className="flex h-9 min-w-0 flex-1 items-center justify-center gap-1 rounded-full px-1.5 text-sm font-medium tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
        >
          <span aria-live="polite" className="truncate">{describeRange(range)}</span>
          <ChevronDown
            aria-hidden="true"
            className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-180")}
          />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            aria-label="Choose dates"
            align="center"
            sideOffset={8}
            collisionPadding={12}
            // Focus would otherwise land on the first choice with a ring around it
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (event.currentTarget as HTMLElement).focus();
            }}
            className="z-50 max-h-(--radix-popover-content-available-height) w-[min(20rem,calc(100vw-1.5rem))] origin-(--radix-popover-content-transform-origin) overflow-y-auto rounded-2xl border border-border bg-popover p-3 text-popover-foreground shadow-xl outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
          >
            <RangeChoices range={range} onDone={() => setIsOpen(false)} />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {step("Later", after, <ChevronRight />)}
    </div>
  );
}

function RangeChoices({ range, onDone }: { range: DateRange; onDone: () => void }) {
  const id = useId();
  const today = localToday();
  const thisYear = today.slice(0, 4);
  const [year, setYear] = useState(() => (range.kind === "all" || range.until > today ? thisYear : range.until.slice(0, 4)));
  // Everything has no first day worth showing.
  const [since, setSince] = useState(range.kind === "all" ? "" : range.since);
  const [until, setUntil] = useState(range.kind === "all" ? "" : range.until);
  const custom = rangeBetween(since, until);

  const choose = (next: DateRange | null) => {
    if (!next) return;
    setRange(next);
    onDone();
  };
  const preset = (code: string, label: string) => (
    <button
      type="button"
      aria-pressed={range.code === code}
      onClick={() => choose(readRange(code))}
      className={cn(getChoiceClass(range.code === code), "flex-1 whitespace-nowrap")}
    >
      {label}
    </button>
  );

  return (
    <>
      <div className="flex gap-1">
        {preset(RECENT, "Last 3 months")}
        {preset(ALL, "All time")}
      </div>

      <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full pointer-coarse:size-11"
          aria-label="Earlier year"
          disabled={year <= "2000"}
          onClick={() => setYear(String(Number(year) - 1))}
        >
          <ChevronLeft />
        </Button>
        <button
          type="button"
          aria-pressed={range.code === year}
          aria-label={`All of ${year}`}
          onClick={() => choose(readRange(year))}
          className={cn(getChoiceClass(range.code === year), "tabular-nums")}
        >
          All of {year}
        </button>
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full pointer-coarse:size-11"
          aria-label="Later year"
          disabled={year >= thisYear}
          onClick={() => setYear(String(Number(year) + 1))}
        >
          <ChevronRight />
        </Button>
      </div>
      <div className="mt-1 grid grid-cols-4 gap-1">
        {MONTHS.map(({ number, short, long }) => {
          const code = `${year}-${number}`;
          const isInside = range.kind !== "all" && `${code}-01` >= range.since && `${code}-28` <= range.until;
          return (
            <button
              key={number}
              type="button"
              aria-label={`${long} ${year}`}
              aria-pressed={range.code === code}
              disabled={code > today.slice(0, 7)}
              onClick={() => choose(readRange(code))}
              className={cn(getChoiceClass(range.code === code), isInside && range.code !== code && "bg-muted")}
            >
              {short}
            </button>
          );
        })}
      </div>

      <form
        className="mt-3 border-t border-border pt-3"
        onSubmit={(event) => {
          event.preventDefault();
          choose(custom);
        }}
      >
        <div className="grid grid-cols-2 gap-2">
          {([
            ["From", since, setSince],
            ["To", until, setUntil],
          ] as const).map(([label, value, onChange]) => (
            <div key={label} className="min-w-0">
              <label htmlFor={`${id}-${label}`} className="mb-1 block text-xs text-muted-foreground">
                {label}
              </label>
              <input
                id={`${id}-${label}`}
                type="date"
                required
                min="2000-01-01"
                max="2099-12-31"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                // iOS gives dates a width of their own
                className={cn(FIELD_CLASS, "appearance-none px-2")}
              />
            </div>
          ))}
        </div>
        {custom && custom.code !== range.code && (
          <Button type="submit" className="mt-2 w-full pointer-coarse:h-11">
            Show these dates
          </Button>
        )}
        {since && until && since > until && (
          <p role="alert" className="mt-2 text-xs text-muted-foreground">
            The first date has to come before the second.
          </p>
        )}
      </form>
    </>
  );
}
