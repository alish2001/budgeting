"use client";

import { useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { MonthField, NumberField, TextField } from "@/components/dashboard/lab-fields";
import { Reveal } from "@/components/dashboard/reveal";
import { PriceFields, ScheduleFields, withSchedule } from "@/components/dashboard/vesting-fields";
import { Button } from "@/components/ui/button";
import { createId } from "@/lib/budget-plan";
import { addMonths, toMonthKey } from "@/lib/lab";
import { countShares, describeNext, describeVesting, USUAL_VESTING } from "@/lib/stock";
import { cleanTicker, findStockPrice, type StockPrice } from "@/lib/stock-price";
import { cn } from "@/lib/utils";
import type { PayDetails, StockGrant } from "@/types/budget";

const isBlank = ({ name, shares, price }: StockGrant) => !name.trim() && shares === 0 && price === 0;

/** What to save, or null while one of them still needs its number of shares. */
export function finishGrants(grants: StockGrant[]): StockGrant[] | null {
  const started = grants.filter((grant) => !isBlank(grant));
  if (started.some(({ shares }) => shares === 0)) return null;
  return started.map((grant) => ({ ...grant, name: grant.name.trim() || "Company stock" }));
}

const MOST_YEARS_AGO = 10;

function createGrant(last?: StockGrant): StockGrant {
  const thisMonth = toMonthKey(new Date());
  // Another grant is nearly always from the same company, on the same terms
  if (last) return { ...last, id: createId(), shares: 0, start: thisMonth };
  return { id: createId(), name: "", shares: 0, price: 0, currency: "CAD", ...USUAL_VESTING, start: thisMonth };
}

/** The stock that comes with a salary: one row each, and the one being changed opened up. */
export function StockPay({
  grants,
  pay,
  onChange,
}: {
  grants: StockGrant[];
  /** With these grants, or null while the salary can't be read. */
  pay: PayDetails | null;
  onChange: (change: (grants: StockGrant[]) => StockGrant[]) => void;
}) {
  const [openId, setOpenId] = useState(() => grants.find(isBlank)?.id ?? null);
  const add = () => {
    const grant = createGrant(grants.at(-1));
    onChange((all) => [...all, grant]);
    setOpenId(grant.id);
  };
  return (
    <div className="-mt-1 space-y-1">
      {grants.map((grant) => (
        <GrantRow
          key={grant.id}
          grant={grant}
          pay={pay}
          isOpen={grant.id === openId}
          onToggle={() => setOpenId(grant.id === openId ? null : grant.id)}
          onChange={(change) => onChange((all) => all.map((one) => (one.id === grant.id ? change(one) : one)))}
          onRemove={() => onChange((all) => all.filter(({ id }) => id !== grant.id))}
        />
      ))}
      <Button type="button" variant="ghost" size="sm" className="-ml-2 text-muted-foreground pointer-coarse:h-11" onClick={add}>
        <Plus /> {grants.length > 0 ? "Another grant" : "Add a grant"}
      </Button>
      <p className="text-xs text-muted-foreground">
        Taxed as pay when it vests, and counted in Future and Lab from then on, at today’s price. Shares you
        already have go under what you own.
      </p>
    </div>
  );
}

function GrantRow({
  grant,
  pay,
  isOpen,
  onToggle,
  onChange,
  onRemove,
}: {
  grant: StockGrant;
  pay: PayDetails | null;
  isOpen: boolean;
  onToggle: () => void;
  onChange: (change: (grant: StockGrant) => StockGrant) => void;
  onRemove: () => void;
}) {
  const thisMonth = toMonthKey(new Date());
  const name = grant.name.trim() || "New grant";
  const set = (patch: Partial<StockGrant>) => onChange((now) => withSchedule(now, patch));
  return (
    // No box of its own: on a phone the fields need the width
    <div className="border-b border-border">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={onToggle}
        className="-mx-1 flex min-h-12 w-[calc(100%+0.5rem)] items-center gap-3 rounded-lg px-1 py-1.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {name}
            {grant.shares > 0 && <span className="font-normal text-muted-foreground">, {countShares(grant.shares)}</span>}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{describeVesting(grant)}</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-150", isOpen && "rotate-180")}
        />
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <Reveal key="fields">
            <GrantFields grant={grant} onChange={set} onUpdate={onChange} />
            <div className="flex items-center gap-2 pb-2 pt-1">
              <p aria-live="polite" className="min-w-0 flex-1 text-xs tabular-nums text-muted-foreground">
                {grant.shares === 0
                  ? "How many shares is it?"
                  : pay
                    ? describeNext(pay, grant, thisMonth)
                    : "Add your salary to see what tax leaves."}
              </p>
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
            </div>
          </Reveal>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Longer than any ticker, so it's a company's name. */
const LONGEST_TICKER = 6;

function GrantFields({
  grant,
  onChange,
  onUpdate,
}: {
  grant: StockGrant;
  onChange: (patch: Partial<StockGrant>) => void;
  /** Goes by the grant as it is by then, for an answer that took a while. */
  onUpdate: (change: (grant: StockGrant) => StockGrant) => void;
}) {
  const [quote, setQuote] = useState<StockPrice | "none" | null>(null);
  const asked = useRef(cleanTicker(grant.name));

  const lookUp = async () => {
    const ticker = cleanTicker(grant.name);
    if (!ticker || ticker.length > LONGEST_TICKER || grant.isPrivate || ticker === asked.current) return;
    asked.current = ticker;
    const answer = await findStockPrice(ticker);
    if (asked.current !== ticker || "problem" in answer) return;
    const [found] = answer.found;
    if (!found || (found.currency !== "USD" && found.currency !== "CAD")) return setQuote("none");
    const { currency, price, inCad } = found;
    onUpdate((now) => {
      // A price someone typed stays
      if (now.price > 0 || cleanTicker(now.name) !== ticker) return now;
      const rate = currency === "USD" ? { rate: inCad ? Math.round(inCad * 1e4) / 1e4 : now.rate } : { rate: undefined };
      return { ...now, price: Math.round(price * 100) / 100, currency, ...rate };
    });
    setQuote(found);
  };
  const isFilledIn = quote && quote !== "none" && Math.abs(quote.price - grant.price) < 0.006 && quote.currency === grant.currency;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-3 pt-1">
      <div onBlur={() => void lookUp()}>
        <TextField
          label="Company or ticker"
          value={grant.name}
          placeholder="Where you work"
          onChange={(name) => {
            onChange({ name });
            setQuote(null);
          }}
        />
      </div>
      <NumberField
        label="Shares in all"
        unit="count"
        value={grant.shares}
        placeholder="0"
        onChange={(shares) => onChange({ shares })}
      />
      <PriceFields value={grant} onChange={onChange}>
        {isFilledIn ? (
          <p className="col-span-2 -mt-1.5 text-xs text-muted-foreground">
            About what {quote.name} costs.{" "}
            <a href={quote.credit.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              Price from {quote.credit.name}
            </a>
          </p>
        ) : quote === "none" && grant.price === 0 ? (
          <p className="col-span-2 -mt-1.5 text-xs text-muted-foreground">No price for that ticker. Type it in.</p>
        ) : null}
      </PriceFields>
      <ScheduleFields value={grant} onChange={onChange}>
        <MonthField
          label="Vesting began"
          value={grant.start}
          thisMonth={addMonths(toMonthKey(new Date()), -12 * MOST_YEARS_AGO)}
          onChange={(start) => onChange({ start })}
        />
      </ScheduleFields>
      <PrivateField isPrivate={grant.isPrivate ?? false} onChange={(isPrivate) => onChange({ isPrivate: isPrivate || undefined })} />
    </div>
  );
}

function PrivateField({ isPrivate, onChange }: { isPrivate: boolean; onChange: (isPrivate: boolean) => void }) {
  return (
    <label className="col-span-2 flex min-h-9 cursor-pointer items-center gap-2.5 text-sm pointer-coarse:min-h-11">
      <input
        type="checkbox"
        checked={isPrivate}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 shrink-0 accent-foreground"
      />
      <span>
        Private company<span className="text-muted-foreground">, nothing to sell yet</span>
      </span>
    </label>
  );
}
