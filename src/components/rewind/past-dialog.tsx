"use client";

import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Bitcoin, Car, HandCoins, House, Shapes, TrendingUp, type LucideIcon } from "lucide-react";
import type { MoneySource } from "@/backend/money-source";
import type { Past, PastListing, PastRef, PastShares, PastThing } from "@/backend/past";
import { FIELD_CLASS, SelectField, SHEET_CLASS, TextField } from "@/components/dashboard/form-fields";
import { Segmented } from "@/components/dashboard/segmented";
import { EMPTY_LOAN, nextId, readDraft, tellStory, toDraft, type LoanDraft } from "@/components/rewind/loan-draft";
import { AddButton, LoanFields, RemoveButton } from "@/components/rewind/loan-fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { getCategoriesInTreeOrder, getCategoryPathLabel } from "@/lib/budget-plan";
import { suggestDebtCategory } from "@/lib/debt";
import { parseAmount } from "@/lib/money-input";
import { PastProblem } from "@/lib/past-problem";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";
import type { BudgetPlan } from "@/types/budget";

type Kind = "property" | "vehicle" | "stock" | "crypto" | "loan" | "other";

const KINDS: { id: Kind; label: string; icon: LucideIcon; name: string; price: string }[] = [
  { id: "property", label: "Home", icon: House, name: "Lake cabin", price: "210000" },
  { id: "vehicle", label: "Car", icon: Car, name: "Camper van", price: "42000" },
  { id: "stock", label: "Stocks", icon: TrendingUp, name: "", price: "" },
  { id: "crypto", label: "Crypto", icon: Bitcoin, name: "", price: "" },
  { id: "loan", label: "Loan", icon: HandCoins, name: "Student loan", price: "" },
  { id: "other", label: "Other", icon: Shapes, name: "Cello", price: "6500" },
];

const kindOf = (past: Past): Kind => (past.type === "loan" ? "loan" : past.kind);
const show = (value: number | null) => (value === null ? "" : String(Number(value.toPrecision(12))));
/** Amounts of coins have more decimals than money. */
const parseUnits = (text: string) => {
  const value = Number(text.replace(/[,\s]/g, ""));
  return text.trim() && Number.isFinite(value) && value > 0 ? value : null;
};
const parsePrice = (text: string) => {
  const plain = Number(text.replace(/[$,\s]/g, ""));
  return Number.isFinite(plain) && plain >= 0 ? plain : null;
};

/** What the form opens with: something that's here already, or the start of something new. */
export interface PastStart {
  ref?: PastRef;
  /** The same, by what the app calls it. A car's loan opens the car. */
  appId?: string;
  draft?: { kind: Kind; name?: string; worthNow?: string; rate?: string; payment?: string; owed?: string; isLine?: boolean };
}

type Source = Pick<MoneySource, "past" | "pastList" | "plan" | "savePast" | "removePast" | "joinPast">;

interface PastDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  today: string;
  source: Source;
  start: PastStart;
  onSaved: (isNew: boolean) => void | Promise<void>;
}

/** What's known before anything is typed. */
interface Known {
  listings: PastListing[];
  plan: BudgetPlan | null;
  editing: Past | null;
  listing: PastListing | null;
}

const LOADING = "Looking up what’s known";
const LOST = "That couldn’t be read just now. Close this and try again.";

/** Something that happened before Oversight knew about it. The days since get worked out. */
export function PastDialog({ isOpen, onOpenChange, ...rest }: PastDialogProps) {
  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        onOpenAutoFocus={(event) => {
          // On a phone the keyboard would cover what's there to read first.
          if (!window.matchMedia("(pointer: coarse)").matches) return;
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        className={cn(
          SHEET_CLASS,
          "flex max-h-[calc(var(--visible-height,100dvh)-1rem)] flex-col gap-0 overflow-hidden p-0 data-[keyboard=open]:py-0 sm:max-w-lg",
          // The clock and battery sit in the top right corner of some phones, over the page.
          "max-sm:not-data-[keyboard=open]:max-h-[calc(100dvh-max(4rem,env(safe-area-inset-top)))]",
          "[&>[data-slot=dialog-close]]:top-3 [&>[data-slot=dialog-close]]:p-2 max-sm:[&>[data-slot=dialog-close]]:left-3 max-sm:[&>[data-slot=dialog-close]]:right-auto",
        )}
      >
        <PastLoader {...rest} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

type Inside = Omit<PastDialogProps, "isOpen" | "onOpenChange"> & { onDone: () => void };

/** Reads what's there first, so one thing never ends up in two entries. */
function PastLoader({ start, source, ...rest }: Inside) {
  const [ref, setRef] = useState<PastRef | null>(start.ref ?? null);
  const [known, setKnown] = useState<Known | null>(null);
  const [isLost, setIsLost] = useState(false);
  const { appId } = start;

  useEffect(() => {
    let isCurrent = true;
    const look = async () => {
      const [listings, plan] = await Promise.all([source.pastList(), source.plan()]);
      const found = ref ?? listings.find((listing) => appId !== undefined && (listing.appId === appId || listing.loanAppId === appId)) ?? null;
      const editing = found && await source.past({ accountId: found.accountId, assetId: found.assetId });
      // A car's loan opens the car
      const listing = editing && (listings.find(({ accountId, assetId }) => accountId === (editing.accountId ?? found.accountId) && (editing.type !== "shares" || assetId === found.assetId)) ?? null);
      if ((ref || appId !== undefined) && !editing) throw new Error("It isn’t there");
      if (isCurrent) setKnown({ listings, plan, editing, listing });
    };
    look().catch(() => isCurrent && setIsLost(true));
    return () => {
      isCurrent = false;
    };
  }, [source, ref, appId]);

  if (!known) {
    return (
      <div className="grid min-h-60 place-items-center px-6 text-center">
        <DialogTitle className="sr-only">{LOADING}</DialogTitle>
        <p role={isLost ? "alert" : "status"} className="text-sm text-muted-foreground">{isLost ? LOST : LOADING}</p>
      </div>
    );
  }
  return (
    <PastForm key={known.listing?.accountId ?? "new"} {...rest} {...known} source={source} draft={known.editing ? undefined : start.draft}
      onPick={({ accountId, assetId }) => {
        setKnown(null);
        setRef({ accountId, assetId });
      }} />
  );
}

type Draft = NonNullable<PastStart["draft"]>;

/** A loan from what the debt form had in it. What's owed today is as good as a statement. */
const startLoan = ({ rate = "", payment = "", owed, isLine = false }: Draft, today: string): LoanDraft =>
  ({ ...EMPTY_LOAN, isLine, rate, payment, events: owed ? [{ id: nextId(), kind: "owed", on: today, amount: owed }] : [] });

const KIND_OF_LISTING: Record<string, Kind> = { property: "property", vehicle: "vehicle", other: "other", loan: "loan", mortgage: "loan", line_of_credit: "loan" };
/** Shares go by their ticker, so they're never the same thing by another name. */
const kindOfListing = ({ accountKind }: PastListing): Kind | undefined => KIND_OF_LISTING[accountKind];

const LEAVE_OUT = "none";
const UNASSIGNED = "category:";

function PastForm({ today, editing, listing, listings, plan, source, draft, onPick, onSaved, onDone }:
  Omit<Inside, "start"> & Known & { draft?: Draft; onPick: (listing: PastListing) => void }) {
  const thing = editing?.type === "thing" ? editing : null;
  const shares = editing?.type === "shares" ? editing : null;
  const [kind, setKind] = useState<Kind>(editing ? kindOf(editing) : (draft?.kind ?? "vehicle"));
  const [name, setName] = useState(shares ? "" : (editing?.name ?? draft?.name ?? ""));
  const [on, setOn] = useState(thing?.boughtOn ?? (editing?.type === "loan" ? editing.startedOn : null) ?? (draft ? "" : null) ?? `${Number(today.slice(0, 4)) - 4}-06-01`);
  const [cost, setCost] = useState(show(thing?.price || null));
  const [worthNow, setWorthNow] = useState(thing ? show(thing.worthNow) : (draft?.worthNow ?? ""));
  const [sold, setSold] = useState(thing?.sold ? { on: thing.sold.on, price: show(thing.sold.price) } : null);
  const loanBefore = editing && "loan" in editing ? editing.loan : null;
  const [isBorrowed, setIsBorrowed] = useState(loanBefore !== null);
  const [loan, setLoan] = useState(() => (loanBefore ? toDraft(loanBefore) : draft ? startLoan(draft, today) : EMPTY_LOAN));
  /** A loan that's listed by itself, and is for this. */
  const [loanFrom, setLoanFrom] = useState<PastListing | null>(null);
  /** How the plan pays it, once somebody chose. */
  const [paidBy, setPaidBy] = useState<string | null>(null);
  const [symbol, setSymbol] = useState(shares?.symbol ?? "");
  const [fullName, setFullName] = useState(shares?.name ?? "");
  const [account, setAccount] = useState(shares?.account ?? "");
  const [currency, setCurrency] = useState<PastShares["currency"]>(shares?.currency ?? "USD");
  const [priceNow, setPriceNow] = useState("");
  const [trades, setTrades] = useState(() =>
    shares?.trades.length
      ? shares.trades.map(({ on, units, price }) => ({ id: nextId(), isSale: units < 0, on, units: show(Math.abs(units)), price: show(price) }))
      : [{ id: nextId(), isSale: false, on: `${Number(today.slice(0, 4)) - 2}-01-02`, units: "", price: "" }]);
  const [isBusy, setIsBusy] = useState(false);
  const [isSure, setIsSure] = useState(false);
  const [problem, setProblem] = useState("");

  const about = KINDS.find(({ id }) => id === kind)!;
  const isShares = kind === "stock" || kind === "crypto";
  const price = parseAmount(cost);
  const canRemove = editing !== null && (thing !== null ? listing?.hasPast || !listing?.isFed : (shares ? shares.trades.length > 0 : (loanBefore?.principal ?? 0) > 0));


  const isForget = listing?.isFed === true && !isShares;
  const isLoan = kind === "loan";
  const ofKind = listings.filter((other) => other.accountId !== listing?.accountId && other.closedOn === null && kindOfListing(other) === kind);
  /** Here already without its past, so it may be what's being typed. */
  const maybeThese = editing ? [] : ofKind.filter(({ hasPast }) => !hasPast);
  /** Could be the same thing entered twice. Two that both know their past or have a source each can't be joined. */
  const maybeTwice = listing && !isShares && listing.closedOn === null ? ofKind.filter((other) => !(other.hasPast && listing.hasPast) && !(other.isFed && listing.isFed)) : [];
  const looseLoans = listings.filter(({ accountKind }) => accountKind === "loan" || accountKind === "mortgage");
  const wholeAccounts = listings.filter(({ accountKind, assetKind, value }) => (accountKind === "brokerage" || accountKind === "retirement") && assetKind === "currency" && value);

  const borrows = isLoan || (isBorrowed && !isShares);
  const monthly = useMemo(() => {
    const terms = borrows && on && on <= today ? readDraft(loan, { price: isLoan ? null : price, startedOn: on, today }) : "";
    if (typeof terms === "string" || terms.isLine) return null;
    const { endedOn, payment } = tellStory(terms, on, kind === "property" ? 2 : 12, today);
    const last = terms.events.filter((event) => event.kind === "payment").sort((a, b) => a.on.localeCompare(b.on)).at(-1)?.amount ?? payment;
    return endedOn || last <= 0 ? null : (last * terms.perYear) / 12;
  }, [borrows, isLoan, loan, price, on, today, kind]);
  const loanAppId = loanFrom?.appId ?? (isLoan ? listing?.appId : listing?.loanAppId);
  const debtLine = plan?.budgetItems.find(({ id }) => id === loanAppId);
  const isPaid = debtLine?.debt !== undefined && (debtLine.amount > 0 || debtLine.debt.repayment !== undefined);
  const lines = plan?.budgetItems.filter((item) => !item.debt && !item.fromPay && item.amount > 0) ?? [];
  const asksPlan = plan !== null && monthly !== null && !isPaid;
  const suggestPaidBy = () => {
    const same = lines.find(({ amount }) => Math.abs(amount - monthly!) <= Math.max(1, monthly! * 0.02));
    if (same) return `item:${same.id}`;
    const category = suggestDebtCategory(plan!, kind === "property" ? "mortgage" : kind === "vehicle" ? "car loan" : name);
    return `category:${category ?? ""}`;
  };
  const paidByNow = asksPlan ? (paidBy ?? suggestPaidBy()) : LEAVE_OUT;
  const readPaidBy = (): Pick<PastThing, "plan"> => {
    if (paidByNow === LEAVE_OUT) return {};
    const [, sort, id] = /^(item|category):(.*)$/.exec(paidByNow)!;
    return { plan: sort === "item" ? { itemId: id } : { categoryId: id || null } };
  };

  const chooseLoan = async (accountId: string) => {
    const chosen = looseLoans.find((each) => each.accountId === accountId) ?? null;
    if (!chosen) {
      setLoanFrom(null);
      return setLoan(loanBefore ? toDraft(loanBefore) : EMPTY_LOAN);
    }
    const past = await source.past({ accountId, assetId: chosen.assetId }).catch(() => null);
    if (past?.type !== "loan") return setProblem("That loan couldn’t be read just now. Try again in a moment.");
    setLoanFrom(chosen);
    setLoan({ ...toDraft({ ...past.loan, isLine: false }), down: loan.down });
  };

  const read = (): Past | string => {
    if (kind === "stock" || kind === "crypto") {
      if (!symbol.trim()) return "Fill in its ticker, such as SHOP or BTC.";
      const read: PastShares["trades"] = [];
      for (const trade of trades) {
        const units = parseUnits(trade.units);
        const each = trade.price.trim() ? parsePrice(trade.price) : null;
        if (!trade.on || units === null || (trade.price.trim() && each === null)) return "Each time you bought or sold needs a date and how many.";
        read.push({ on: trade.on, units: trade.isSale ? -units : units, price: each });
      }
      if (read.length === 0) return "Add at least one time you bought.";
      const now = priceNow.trim() ? parsePrice(priceNow) : null;
      if (priceNow.trim() && now === null) return "The price today should be a number.";
      return {
        type: "shares", accountId: shares?.accountId, assetId: shares?.assetId, kind, symbol: symbol.trim().replace(/^\$/, "").toUpperCase(),
        name: fullName.trim(), account: account.trim(), currency, priceNow: now, trades: read,
      };
    }
    if (!name.trim()) return "Give it a name.";
    if (!on) return "Fill in when it was.";
    const terms = kind === "loan" || isBorrowed ? readDraft(loan, { price: kind === "loan" ? null : price, startedOn: on, today }) : null;
    if (kind === "loan") return typeof terms === "string" ? terms : { type: "loan", accountId: editing?.type === "loan" ? editing.accountId : undefined, name: name.trim(), startedOn: on, loan: terms!, ...readPaidBy() };
    if (!price) return "Fill in what it cost.";
    const now = worthNow.trim() ? parseAmount(worthNow) : null;
    if (worthNow.trim() && now === null) return "What it’s worth today should be an amount.";
    const soldFor = sold && parseAmount(sold.price);
    if (sold && (!sold.on || soldFor === null)) return "Fill in when you sold it, and for how much.";
    if (typeof terms === "string") return terms;
    return {
      type: "thing", accountId: thing?.accountId, kind, name: name.trim(), boughtOn: on, price, worthNow: sold ? null : now,
      sold: sold && { on: sold.on, price: soldFor! }, loan: terms,
      ...(terms && { ...readPaidBy(), ...(loanFrom && { loanAccountId: loanFrom.accountId }) }),
    };
  };

  const run = async (work: () => Promise<void>) => {
    setIsBusy(true);
    setProblem("");
    try {
      await work();
      await onSaved(editing === null);
      onDone();
    } catch (error) {
      setProblem(error instanceof PastProblem ? error.message : "That didn’t go through. Try again in a moment.");
      setIsBusy(false);
    }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const past = read();
    if (typeof past === "string") return setProblem(past);
    void run(() => source.savePast(past));
  };

  return (
    <>
      <div className="px-6 pb-3 pt-4 max-sm:pl-14 max-sm:pr-32">
        <DialogTitle className="leading-6">{editing ? (shares ? `${shares.name || shares.symbol} trades` : editing.name) : "Add to your past"}</DialogTitle>
        <DialogDescription className="sr-only">Say what happened, and the days in between fill themselves in.</DialogDescription>
      </div>
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-6 pb-5 pt-1">
          {!editing && (
            <div role="radiogroup" aria-label="What is it?" className="-mx-2 grid grid-cols-6">
              {KINDS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id} type="button" role="radio" aria-checked={kind === id}
                  onClick={() => { setKind(id); setProblem(""); }}
                  className={cn(
                    "relative flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-xl text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    kind === id ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {kind === id && <motion.span layoutId="past-kind" transition={{ type: "spring", stiffness: 520, damping: 40 }} className="absolute inset-0 rounded-xl bg-muted" />}
                  <Icon aria-hidden className="relative size-5" strokeWidth={1.6} />
                  <span className="relative">{label}</span>
                </button>
              ))}
            </div>
          )}

          {isShares ? (
            <>
              {!shares && (
                <div className="grid grid-cols-2 gap-3">
                  <TextField label="Ticker" value={symbol} onChange={setSymbol} placeholder={kind === "stock" ? "SHOP" : "BTC"} autoCapitalize="characters" spellCheck={false} />
                  <TextField label="Name, if you like" value={fullName} onChange={setFullName} placeholder={kind === "stock" ? "Shopify" : "Bitcoin"} />
                  <TextField label="Held in" value={account} onChange={setAccount} placeholder={kind === "stock" ? "TFSA" : "Wallet"} />
                  <SelectField label="Prices in" value={currency} onChange={(value) => setCurrency(value as PastShares["currency"])}>
                    <option value="USD">US dollars</option>
                    <option value="CAD">Canadian dollars</option>
                  </SelectField>
                </div>
              )}
              <fieldset className="min-w-0">
                <legend className="text-sm font-medium">When you bought and sold</legend>
                <ul className="mt-2 space-y-4 sm:space-y-2">
                  {trades.map(({ id, isSale, on, units, price }, index) => {
                    const set = (changes: object) => setTrades(trades.map((trade) => (trade.id === id ? { ...trade, ...changes } : trade)));
                    return (
                      <li key={id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,1fr)_auto]">
                        <select aria-label={`Bought or sold, ${index + 1}`} value={isSale ? "sold" : "bought"} onChange={(event) => set({ isSale: event.target.value === "sold" })} className={cn(FIELD_CLASS, "px-2")}>
                          <option value="bought">Bought</option>
                          <option value="sold">Sold</option>
                        </select>
                        <input type="date" aria-label={`When, ${index + 1}`} value={on} max={today} min="1970-01-01" onChange={(event) => set({ on: event.target.value })} className={cn(FIELD_CLASS, "px-2")} />
                        <RemoveButton label={`Remove trade ${index + 1}`} onClick={() => setTrades(trades.filter((trade) => trade.id !== id))}
                          className={cn("sm:order-last", trades.length === 1 && "invisible")} />
                        <input aria-label={`How many, ${index + 1}`} value={units} inputMode="decimal" autoComplete="off" placeholder="How many" onChange={(event) => set({ units: event.target.value })} className={cn(FIELD_CLASS, "px-2")} />
                        <input aria-label={`Price each, ${index + 1}`} value={price} inputMode="decimal" autoComplete="off" placeholder="Price each" onChange={(event) => set({ price: event.target.value })} className={cn(FIELD_CLASS, "px-2")} />
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-1 flex flex-wrap gap-x-5">
                  {([["Bought more", false], ["Sold some", true]] as const).map(([label, isSale]) => (
                    <AddButton key={label} onClick={() => setTrades([...trades, { id: nextId(), isSale, on: today, units: "", price: "" }])}>{label}</AddButton>
                  ))}
                </div>
              </fieldset>
              <TextField label="Price today, if you know" value={priceNow} onChange={setPriceNow} inputMode="decimal" placeholder="Leave empty to look it up" />
              {kind === "stock" && <Note>If the shares have split since, use today’s number of shares and prices.</Note>}
              {!shares && wholeAccounts.length > 0 && (
                <Note>{listNames(wholeAccounts.map(({ name }) => name))} already {wholeAccounts.length === 1 ? "counts" : "count"} everything inside as one amount. Shares from there would be counted twice.</Note>
              )}
            </>
          ) : (
            <>
              <TextField label={kind === "loan" ? "What was it for?" : "What is it?"} value={name} onChange={setName} placeholder={about.name} />
              {maybeThese.length > 0 && (
                <div>
                  <Note>Is it one of these? They’re counted already, so add the past there.</Note>
                  <ul className="mt-1.5 flex flex-wrap gap-2">
                    {maybeThese.map((other) => (
                      <li key={other.accountId} className="min-w-0">
                        <Button type="button" size="sm" variant="outline" className="max-w-full rounded-full pointer-coarse:h-11 pointer-coarse:px-4" onClick={() => onPick(other)}>
                          <span className="truncate">{other.name}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {kind === "loan" ? (
                <>
                  <Segmented label="Kind of loan" value={loan.isLine ? "line" : "loan"} className="w-full" onChange={(value) => setLoan({ ...loan, isLine: value === "line" })}
                    options={[{ value: "loan", label: "Regular payments" }, { value: "line", label: "Line of credit" }]} />
                  <TextField label="When it started" type="date" value={on} onChange={setOn} max={today} min="1970-01-01" />
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <TextField label="What it cost" value={cost} onChange={setCost} inputMode="decimal" placeholder={about.price} />
                    <TextField label="When" type="date" value={on} onChange={setOn} max={today} min="1970-01-01" />
                  </div>
                  {!sold && !listing?.isFed && <TextField label="Worth today, if you know" value={worthNow} onChange={setWorthNow} inputMode="decimal" placeholder="Leave empty to estimate" />}
                  <div className="space-y-1">
                    <Check label="I’ve sold it since" isOn={sold !== null} onChange={(isOn) => setSold(isOn ? { on: today, price: "" } : null)} />
                    {sold && (
                      <div className="grid grid-cols-2 gap-3 pb-2">
                        <TextField label="Sold for" value={sold.price} onChange={(price) => setSold({ ...sold, price })} inputMode="decimal" />
                        <TextField label="When you sold it" type="date" value={sold.on} onChange={(on) => setSold({ ...sold, on })} min={on} max={today} />
                      </div>
                    )}
                    <Check label="I borrowed money for it" isOn={isBorrowed} onChange={setIsBorrowed} />
                  </div>
                </>
              )}
              {(kind === "loan" || isBorrowed) && (
                <>
                  {!isLoan && looseLoans.length > 0 && (
                    <SelectField label="Its loan" value={loanFrom?.accountId ?? ""} onChange={(id) => void chooseLoan(id)}>
                      <option value="">{loanBefore ? "As it is" : "Not added yet"}</option>
                      {looseLoans.map((each) => <option key={each.accountId} value={each.accountId}>{each.name}, already in your debts</option>)}
                    </SelectField>
                  )}
                  <LoanFields draft={loan} onChange={setLoan} startedOn={on} today={today} price={kind === "loan" ? undefined : price} compoundsPerYear={kind === "property" ? 2 : 12} />
                  {asksPlan && (
                    <SelectField label={`${formatWholeMoney(monthly)} a month in your plan`} value={paidByNow} onChange={setPaidBy}>
                      {lines.length > 0 && (
                        <optgroup label="Already there as">
                          {lines.map((item) => <option key={item.id} value={`item:${item.id}`}>Already there: {item.label} ({formatMoney(item.amount)})</option>)}
                        </optgroup>
                      )}
                      <optgroup label="Add it to">
                        {getCategoriesInTreeOrder(plan).map(({ category }) => (
                          <option key={category.id} value={`category:${category.id}`}>Add it to {getCategoryPathLabel(plan, category.id)}</option>
                        ))}
                        <option value={UNASSIGNED}>Add it without a category</option>
                      </optgroup>
                      <option value={LEAVE_OUT}>Leave it out for now</option>
                    </SelectField>
                  )}
                </>
              )}
              {maybeTwice.length > 0 && (
                <Twice others={maybeTwice} isBusy={isBusy} onJoin={(other) => {
                  const mine = { accountId: listing!.accountId, assetId: listing!.assetId };
                  const theirs = { accountId: other.accountId, assetId: other.assetId };
                  void run(() => source.joinPast(listing!.hasPast ? { from: mine, into: theirs } : { from: theirs, into: mine }));
                }} />
              )}
            </>
          )}
        </div>
        <div className="border-t border-border/70 px-6 pb-4 pt-3 max-sm:pb-0">
          {isSure && (isForget || loanBefore) && (
            <p role="status" className="pb-3 text-sm text-muted-foreground">
              {[isForget ? `${editing!.name} stays, as its source has it.` : "", thing && loanBefore ? "Its loan goes too." : ""].filter(Boolean).join(" ")}
            </p>
          )}
          {problem && <p role="alert" className="pb-3 text-sm text-destructive">{problem}</p>}
          <div className="flex gap-3">
            {canRemove && listing && (
              <Button type="button" size="lg" variant="outline" disabled={isBusy} onClick={() => (isSure ? void run(() => source.removePast({ accountId: listing!.accountId, assetId: listing!.assetId })) : setIsSure(true))}>
                {isSure ? "Yes, remove it" : isForget ? "Forget its past" : "Remove"}
              </Button>
            )}
            <Button type="submit" size="lg" disabled={isBusy} className="flex-1">{isBusy ? "Working out the past" : editing ? "Save" : "Add it"}</Button>
          </div>
        </div>
      </form>
    </>
  );
}

function listNames(names: string[], word = "and"): string {
  const some = names.slice(0, 3);
  return some.length === 1 ? some[0] : `${some.slice(0, -1).join(", ")} ${word} ${some.at(-1)}`;
}

/** Out of the way until it's needed: the same thing can come from two places. */
function Twice({ others, isBusy, onJoin }: { others: PastListing[]; isBusy: boolean; onJoin: (other: PastListing) => void }) {
  const [chosen, setChosen] = useState<PastListing | null>(null);
  return (
    <details className="text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">Is this listed twice?</summary>
      <Note>Choose the other one. They become one, with the past and payment of both.</Note>
      <ul className="mt-2 flex flex-wrap gap-2">
        {others.map((other) => (
          <li key={other.accountId} className="min-w-0">
            <Button type="button" size="sm" disabled={isBusy} variant={chosen === other ? "default" : "outline"} className="max-w-full rounded-full pointer-coarse:h-11 pointer-coarse:px-4"
              onClick={() => (chosen === other ? onJoin(other) : setChosen(other))}>
              <span className="truncate">{chosen === other ? `Yes, same as ${other.name}` : other.name}</span>
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

const Note = ({ children }: { children: React.ReactNode }) => <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>;

function Check({ label, isOn, onChange }: { label: string; isOn: boolean; onChange: (isOn: boolean) => void }) {
  return (
    <label className="flex min-h-11 items-center gap-3 text-sm">
      <input type="checkbox" checked={isOn} onChange={(event) => onChange(event.target.checked)} className="size-4 accent-foreground" />
      {label}
    </label>
  );
}
