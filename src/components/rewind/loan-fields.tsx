"use client";

import { useMemo } from "react";
import { Plus, X } from "lucide-react";
import { FIELD_CLASS, SelectField, TextField } from "@/components/dashboard/form-fields";
import { guessBorrowed, nextId, readDraft, tellStory, type EventKind, type LoanDraft, type LoanStory } from "@/components/rewind/loan-draft";
import { addMonthsTo, toTime } from "@/lib/loan-history";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";

const HOW_OFTEN: { value: LoanDraft["perYear"]; label: string; each: string }[] = [
  { value: 12, label: "Every month", each: "a month" }, { value: 26, label: "Every two weeks", each: "every two weeks" },
  { value: 24, label: "Twice a month", each: "twice a month" }, { value: 52, label: "Every week", each: "a week" },
];
const HAPPENED: Record<EventKind, string> = {
  extra: "Paid extra", payoff: "Paid off the rest", borrowed: "Borrowed more", owed: "Balance was", rate: "Interest became", payment: "Payment became",
};
const monthOf = (day: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

export function AddButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button" onClick={onClick}
      className="inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
    >
      <Plus aria-hidden className="size-4" />{children}
    </button>
  );
}

export function RemoveButton({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button" aria-label={label} onClick={onClick}
      className={cn("grid size-10 place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11", className)}
    >
      <X aria-hidden className="size-4" />
    </button>
  );
}

interface LoanFieldsProps {
  draft: LoanDraft;
  onChange: (draft: LoanDraft) => void;
  startedOn: string;
  today: string;
  /** What the thing cost. Null for a loan by itself, which has nothing to put money down on. */
  price?: number | null;
  compoundsPerYear: number;
}

/** What was agreed, and then what really happened. */
export function LoanFields({ draft, onChange, startedOn, today, price, compoundsPerYear }: LoanFieldsProps) {
  const set = (changes: Partial<LoanDraft>) => onChange({ ...draft, ...changes });
  const { isLine, events } = draft;
  const story = useMemo(() => {
    const loan = startedOn && startedOn <= today ? readDraft(draft, { price: price ?? null, startedOn, today }) : "";
    return typeof loan === "string" ? null : tellStory(loan, startedOn, compoundsPerYear, today);
  }, [draft, price, startedOn, today, compoundsPerYear]);
  const guess = guessBorrowed(draft, price ?? null);
  const often = HOW_OFTEN.find(({ value }) => value === draft.perYear)!;

  const setEvent = (id: number, changes: Partial<LoanDraft["events"][number]>) =>
    set({ events: events.map((event) => (event.id === id ? { ...event, ...changes } : event)) });
  const add = (kind: EventKind) => {
    const next = addMonthsTo(events.at(-1)?.on || startedOn || today, 1);
    set({ events: [...events, { id: nextId(), kind, on: next > today ? today : next, amount: "" }] });
  };
  const kinds = (Object.keys(HAPPENED) as EventKind[]).filter((kind) => !isLine || kind !== "payment");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        {price !== undefined && (
          <TextField label="You put down" value={draft.down} onChange={(down) => set({ down })} inputMode="decimal" placeholder="0" />
        )}
        <TextField label={isLine ? "First borrowed" : "Borrowed"} value={draft.borrowed} onChange={(borrowed) => set({ borrowed })} inputMode="decimal"
          placeholder={guess ? String(guess) : "20000"} />
        <TextField label="Interest a year" unit="%" value={draft.rate} onChange={(rate) => set({ rate })} inputMode="decimal" placeholder="0" />
        {!isLine && (
          <>
            <TextField label="For how long" value={draft.howLong} onChange={(howLong) => set({ howLong })} placeholder="4 years" />
            <TextField label="Each payment" value={draft.payment} onChange={(payment) => set({ payment })} inputMode="decimal"
              placeholder={story ? story.payment.toFixed(2) : "Worked out"} />
            <SelectField label="Paid" value={draft.perYear} onChange={(value) => set({ perYear: Number(value) as LoanDraft["perYear"] })}>
              {HOW_OFTEN.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </SelectField>
          </>
        )}
      </div>

      <fieldset className="min-w-0">
        <legend className="text-sm font-medium">What happened since</legend>
        {events.length > 0 && (
          <ul className="mt-2 space-y-4 sm:space-y-2">
            {events.map(({ id, kind, on, amount }, index) => (
              <li key={id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,0.8fr)_auto]">
                <select aria-label={`What happened, ${index + 1}`} value={kind} onChange={(event) => setEvent(id, { kind: event.target.value as EventKind })}
                  className={cn(FIELD_CLASS, "truncate px-2 max-sm:col-span-2")}>
                  {kinds.map((each) => <option key={each} value={each}>{isLine && each === "extra" ? "Paid back" : HAPPENED[each]}</option>)}
                </select>
                <RemoveButton label={`Remove ${HAPPENED[kind].toLowerCase()}, ${index + 1}`} onClick={() => set({ events: events.filter((event) => event.id !== id) })}
                  className="sm:order-last" />
                <input type="date" aria-label={`When, ${index + 1}`} value={on} min={startedOn} max={today} required
                  onChange={(event) => setEvent(id, { on: event.target.value })} className={cn(FIELD_CLASS, "px-2")} />
                {kind === "payoff" ? <span className="hidden sm:block" /> : (
                  <input aria-label={`Amount, ${index + 1}`} value={amount} inputMode="decimal" autoComplete="off" placeholder={kind === "rate" ? "%" : "$"}
                    onChange={(event) => setEvent(id, { amount: event.target.value })} className={cn(FIELD_CLASS, "px-2")} />
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-1 flex flex-wrap gap-x-5">
          <AddButton onClick={() => add("extra")}>{isLine ? "Paid back" : "Lump sum"}</AddButton>
          <AddButton onClick={() => add(isLine ? "borrowed" : "payoff")}>{isLine ? "Borrowed more" : "Paid it off"}</AddButton>
          <AddButton onClick={() => add("owed")}>Balance from a statement</AddButton>
        </div>
      </fieldset>

      {story && <LoanCurve story={story} startedOn={startedOn} today={today} each={often.each} isLine={isLine} />}
    </div>
  );
}

/** What was owed, going down for real, over how it would have gone. */
function LoanCurve({ story, startedOn, today, each, isLine }: { story: LoanStory; startedOn: string; today: string; each: string; isLine: boolean }) {
  const { planned, actual, endedOn, plannedEnd, payment } = story;
  const start = toTime(startedOn);
  const last = toTime([plannedEnd ?? today, endedOn ?? today].sort().at(-1)!);
  const top = Math.max(1, ...actual.map(({ value }) => value));
  const x = (on: string) => ((toTime(on) - start) / Math.max(1, last - start)) * 100;
  const y = (value: number) => 100 - (value / top) * 100;
  const line = (history: LoanStory["actual"]) =>
    history.filter(({ on }) => toTime(on) <= last).map(({ on, value }, index) => `${index ? "L" : "M"}${x(on).toFixed(2)} ${Math.max(0, y(value)).toFixed(2)}`).join("");
  const owedNow = actual.at(-1)!.value;
  const until = endedOn ?? today;
  const early = endedOn && plannedEnd ? Math.round((toTime(plannedEnd) - toTime(endedOn)) / 86_400_000 / 30.44) : 0;
  const drawn = `${line(actual)}L${x(until).toFixed(2)} ${y(owedNow).toFixed(2)}`;

  return (
    <figure>
      <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="h-20 w-full overflow-visible">
        <path d={`${drawn}L${x(until).toFixed(2)} 100L0 100Z`} fill="#f0607a" opacity={0.18} />
        <path d={line(planned)} fill="none" stroke="var(--muted-foreground)" strokeWidth={1.5} strokeDasharray="3 4" opacity={0.6} vectorEffect="non-scaling-stroke" />
        <path d={drawn} fill="none" stroke="#f0607a" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption role="status" className="mt-2 text-sm text-muted-foreground tabular-nums">
        {!isLine && `${formatMoney(payment)} ${each}. `}
        <span className="text-foreground">
          {endedOn
            ? `Paid off in ${monthOf(endedOn)}${early >= 1 ? `, ${early === 1 ? "a month" : `${early} months`} early` : ""}.`
            : `${formatWholeMoney(owedNow)} still owed today.`}
        </span>
      </figcaption>
    </figure>
  );
}
