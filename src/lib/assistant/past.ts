import type { LoanEvent, Past, PastListing, PastLoan, PastRef, PastShares, PastThing } from "@/backend/past";
import { tellStory } from "@/components/rewind/loan-draft";
import { quote } from "@/lib/assistant/look";
import type { ToolInput } from "@/lib/assistant/tools";
import { regularPayment } from "@/lib/loan-history";
import { PastProblem } from "@/lib/past-problem";
import { formatMoney, formatWholeMoney } from "@/lib/utils";

/** Where what happened before is kept. */
export interface PastBooks {
  list(): Promise<PastListing[]>;
  read(ref: PastRef): Promise<Past | null>;
  save(past: Past): Promise<void>;
  remove(ref: PastRef): Promise<void>;
  /** Makes one of two entries that are the same thing. */
  join(two: { from: PastRef; into: PastRef }): Promise<void>;
  /** Has the page show what came of it. */
  follow(): Promise<void>;
}

type Entry = NonNullable<ToolInput<"change_past">["save"]>[number];
type SaidLoan = NonNullable<Entry["loan"]>;
type Kind = NonNullable<Entry["what"]>;

const LOAN_KINDS = ["loan", "mortgage", "line_of_credit"];
const THINGS: Partial<Record<Kind, PastThing["kind"]>> = { home: "property", car: "vehicle", thing: "other" };
const PER_YEAR = { month: 12, "half month": 24, "two weeks": 26, week: 52 } as const;
const EVENTS: Record<NonNullable<SaidLoan["events"]>[number]["what"], LoanEvent["kind"]> = {
  "lump sum": "extra", "paid off": "payoff", "borrowed more": "borrowed", balance: "owed", "new interest": "rate", "new payment": "payment",
};
const EVENT_NAMES = Object.fromEntries(Object.entries(EVENTS).map(([said, kind]) => [kind, said]));

const sayDay = (day: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const count = (many: number, one: string) => `${many.toLocaleString("en-US")} ${one}${many === 1 ? "" : "s"}`;
const units = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });

/** What kind it is, the way a request names it. */
function kindOf({ accountKind, assetKind }: PastListing): Kind {
  if (accountKind === "line_of_credit") return "line of credit";
  if (LOAN_KINDS.includes(accountKind)) return "loan";
  if (assetKind === "crypto") return "coin";
  if (assetKind === "stock" || assetKind === "fund") return "stock";
  const kind = assetKind === "currency" ? accountKind : assetKind;
  return kind === "property" ? "home" : kind === "vehicle" ? "car" : "thing";
}

/** An account whose shares and coins are in there as one amount. */
const isWhole = ({ assetKind, accountKind }: PastListing) => assetKind === "currency" && (accountKind === "brokerage" || accountKind === "retirement");
const isShares = (kind: Kind) => kind === "stock" || kind === "coin";
const nameOf = (listing: PastListing) => (isShares(kindOf(listing)) ? `${listing.symbol ?? listing.asset} in ${listing.name}` : listing.name);

/** One line for the model. */
export function describeListing(listing: PastListing): string {
  const { name, symbol, asset, value, units: held, openedOn, closedOn, isFed, hasPast, owedOnIt } = listing;
  const kind = kindOf(listing);
  return [
    `${quote(isShares(kind) ? `${symbol ?? ""} ${asset}` : name)} ${isWhole(listing) ? "investments" : kind}`,
    isShares(kind) && `${units.format(held)} held in ${quote(name)}`,
    value === null ? "no price" : value < 0 ? `${formatWholeMoney(-value)} owed` : `worth ${formatWholeMoney(value)}`,
    owedOnIt !== null && `bought with a loan, ${formatWholeMoney(owedOnIt)} owed`,
    openedOn && `since ${openedOn}`,
    closedOn && `over ${closedOn}`,
    isFed && "fed by a bank or Lunch Money",
    isWhole(listing) ? "only an amount, its past can't be told" : hasPast ? "past known" : "past not known",
  ].filter(Boolean).join(", ");
}

/** Everything that was said about one, in the words the tool takes. */
export function toDetails(past: Past): Record<string, unknown> {
  const toLoan = ({ principal, down, annualRate, months, payment, perYear, events }: PastLoan) => ({
    borrowed: principal, down, interest: annualRate, months, payment, paymentsAYear: perYear,
    events: events.map((event) => ({ what: EVENT_NAMES[event.kind], on: event.on, ...("amount" in event && { amount: event.amount }) })),
  });
  if (past.type === "thing") {
    const { name, boughtOn, price, worthNow, sold, loan } = past;
    return { name, on: boughtOn, price, worthNow, sold, loan: loan && toLoan(loan) };
  }
  if (past.type === "loan") return { name: past.name, on: past.startedOn, loan: toLoan(past.loan) };
  return {
    ticker: past.symbol, account: past.account, currency: past.currency,
    trades: past.trades.map(({ on, units, price }) => ({ do: units < 0 ? "sell" : "buy", on, units: Math.abs(units), price })),
  };
}

const ask = (name: string, what: string) => new PastProblem(`${name} needs ${what}. Look for it in what the person gave you, or ask. Don’t guess.`);

/** The yearly interest that makes a loan end on time with this payment. Null when none does. */
export function findInterest({ principal, payment, months, perYear, compoundsPerYear }: {
  principal: number; payment: number; months: number; perYear: number; compoundsPerYear: number;
}): number | null {
  const at = (annualRate: number) => regularPayment({ principal, annualRate, compoundsPerYear, perYear, months });
  // A cent or two a payment is rounding
  if (payment < at(0) - 0.02 || payment > at(60)) return null;
  let [low, high] = [0, 60];
  for (let tries = 0; tries < 40; tries++) {
    const middle = (low + high) / 2;
    if (at(middle) < payment) low = middle;
    else high = middle;
  }
  return Math.round(low * 100) / 100;
}

function readLoan(said: SaidLoan, before: PastLoan | null, { name, isLine, price, startedOn, compoundsPerYear }: {
  name: string; isLine: boolean; price?: number; startedOn: string; compoundsPerYear: number;
}): { loan: PastLoan; isWorkedOut: boolean } {
  const down = said.down ?? before?.down ?? null;
  const principal = said.borrowed ?? (before?.principal || (price === undefined ? 0 : price - (down ?? 0)));
  if (!(principal > 0)) throw ask(name, isLine ? "how much was borrowed at first (borrowed)" : "how much was borrowed");
  const months = isLine ? null : said.months ?? before?.months ?? null;
  const perYear = said.every ? PER_YEAR[said.every] : before?.perYear ?? 12;
  // New terms mean a new payment, unless somebody gave one
  const hasNewTerms = said.months !== undefined || said.interest !== undefined || said.borrowed !== undefined || said.every !== undefined;
  const payment = isLine ? null : said.payment ?? (hasNewTerms && months ? null : before?.payment ?? null);
  if (!isLine && !months && !payment) throw ask(name, "how long the loan was for (months), or the regular payment");
  let annualRate = said.interest ?? (before && (before.principal > 0 || before.annualRate > 0) ? before.annualRate : undefined);
  let isWorkedOut = false;
  if (annualRate === undefined && payment && months) {
    annualRate = findInterest({ principal, payment, months, perYear, compoundsPerYear }) ?? undefined;
    isWorkedOut = annualRate !== undefined;
    if (!isWorkedOut) throw new PastProblem(`${name}: that payment doesn’t pay back ${formatMoney(principal)} in ${months} months. Check borrowed, months, payment and every.`);
  }
  if (annualRate === undefined) throw ask(name, "its interest, or both the term and the regular payment to work it out from");

  const added = (said.events ?? []).map(({ what, on, amount }): LoanEvent => {
    const kind = EVENTS[what];
    if (on < startedOn) throw new PastProblem(`${name}: ${what} on ${on} is before the loan began on ${startedOn}.`);
    if (kind === "payoff") return { kind, on };
    if (amount === undefined) throw ask(name, `an amount for ${what} on ${on}`);
    return { kind, on, amount };
  });
  /** Said again, or said better. */
  const isReplaced = (old: LoanEvent) => added.some((event) =>
    event.kind === old.kind && (event.kind === "payoff" || (event.on === old.on
      && (event.kind !== "extra" && event.kind !== "borrowed" || ("amount" in old && event.amount === old.amount)))));
  const events = [...(before?.events ?? []).filter((event) => !isReplaced(event)), ...added].sort((a, b) => a.on.localeCompare(b.on));
  return { loan: { isLine, principal, down, annualRate, months, payment, perYear, events }, isWorkedOut };
}

interface Ready {
  name: string;
  past: Past;
  /** For the person, before it's saved. */
  lines: string[];
  /** For the model, afterwards. */
  facts: Record<string, unknown>;
}

interface Around {
  /** What it's added to. Null for something new. */
  listing: PastListing | null;
  before: Past | null;
  others: PastListing[];
  today: string;
  /** The loan it was bought with, when that's listed by itself, and what's known about it. */
  itsLoan?: { listing: PastListing; before: Past | null };
  plan?: PastThing["plan"];
}

/** What came of a loan, to compare with a statement. */
function describeLoan({ loan, isWorkedOut }: ReturnType<typeof readLoan>, startedOn: string, compoundsPerYear: number, today: string) {
  const { endedOn, actual, payment } = tellStory(loan, startedOn, compoundsPerYear, today);
  const left = actual.at(-1)?.value ?? 0;
  const extras = loan.events.flatMap((event) => (event.kind === "extra" ? [event.amount] : []));
  const balances = loan.events.filter(({ kind }) => kind === "owed").length;
  return {
    text: [
      `${formatMoney(loan.principal)} borrowed on ${sayDay(startedOn)} at ${loan.annualRate}%${isWorkedOut ? " (worked out)" : ""}`,
      loan.months && `over ${count(loan.months, "month")}`,
      extras.length > 0 && `${count(extras.length, "lump sum")} of ${formatMoney(extras.reduce((sum, amount) => sum + amount, 0))} in all`,
      balances > 0 && count(balances, "balance"),
      endedOn ? `paid off ${sayDay(endedOn)}` : `${formatMoney(left)} left today`,
    ].filter(Boolean).join(", "),
    facts: {
      ...(endedOn ? { paidOff: endedOn } : { owedToday: left }), interest: loan.annualRate,
      ...(isWorkedOut && { interestIs: "worked out from the payment and term" }), ...(!loan.isLine && { regularPayment: payment }),
    },
  };
}

/** Turns an entry into what gets saved, on top of what's known already. Throws what's missing, in words. */
export function readEntry(entry: Entry, around: Around): Ready {
  const { listing, before, others, today } = around;
  const what = listing ? kindOf(listing) : entry.what;
  if (!what) throw new PastProblem(`${entry.name ?? entry.ticker ?? "One of them"} needs what it is: home, car, thing, loan, line of credit, stock or coin.`);
  if (listing && (isWhole(listing) || !before)) {
    throw new PastProblem(`${listing.name} comes in as only an amount, so its past can’t be added. Adding it again would count it twice. Tell the person.`);
  }
  const ready = isShares(what) ? readShares(entry, what, { listing, before, others, today })
    : what === "loan" || what === "line of credit" ? readBorrowing(entry, what, around)
    : readThing(entry, what, around);
  if (listing) return { ...ready, lines: ready.lines.map((line, index) => (index === 0 ? `Adds to ${line}` : line)) };
  // Names differ between a report and a bank, so the person gets to see what it could be
  const borrows = ready.past.type === "thing" && ready.past.loan !== null;
  const { past } = ready;
  const alike = others.filter((other) => (past.type === "shares"
    ? (isWhole(other) ? other.value !== 0 : isShares(kindOf(other)) && other.symbol === past.symbol)
    : !isWhole(other) && (kindOf(other) === what || (borrows && kindOf(other) === "loan"))));
  const isCounted = past.type === "shares" ? `Make sure ${ready.name} isn’t counted already in` : `Make sure ${ready.name} isn’t one you already have`;
  return { ...ready, lines: [`New: ${ready.lines[0]}`, ...(alike.length > 0 ? [`${isCounted}: ${alike.slice(0, 5).map(nameOf).join(", ")}`] : [])] };
}

function readBorrowing(entry: Entry, what: Kind, { listing, before, today, plan }: Around): Ready {
  const known = before?.type === "loan" ? before : null;
  const name = entry.name ?? known?.name;
  if (!name) throw new PastProblem("A loan needs a name, such as Car loan.");
  const startedOn = entry.on ?? known?.startedOn;
  if (!startedOn) throw ask(name, "when it began (on)");
  // Mortgages here are counted twice a year
  const compoundsPerYear = listing?.accountKind === "mortgage" ? 2 : 12;
  const read = readLoan(entry.loan ?? {}, known?.loan ?? null, { name, isLine: what === "line of credit", startedOn, compoundsPerYear });
  const { text, facts } = describeLoan(read, startedOn, compoundsPerYear, today);
  return { name, past: { type: "loan", accountId: known?.accountId, name, startedOn, loan: read.loan, ...(plan && { plan }) }, lines: [`${name}: ${text}`], facts };
}

function readThing(entry: Entry, what: Kind, { before, today, itsLoan, plan }: Around): Ready {
  const known = before?.type === "thing" ? before : null;
  const kind = known?.kind ?? THINGS[what]!;
  const name = entry.name ?? known?.name;
  if (!name) throw new PastProblem(`A ${what} needs a name.`);
  const boughtOn = entry.on ?? known?.boughtOn;
  if (!boughtOn) throw ask(name, "when it was bought (on)");
  const price = entry.price ?? (known?.price || undefined);
  if (price === undefined) throw ask(name, "what it cost (price)");
  const sold = entry.sold ?? known?.sold ?? null;
  const compoundsPerYear = kind === "property" ? 2 : 12;
  const loanBefore = itsLoan ? (itsLoan.before?.type === "loan" ? itsLoan.before.loan : null) : known?.loan ?? null;
  const read = entry.loan || loanBefore
    ? readLoan(entry.loan ?? {}, loanBefore, { name: `The loan for ${name}`, isLine: false, price, startedOn: boughtOn, compoundsPerYear })
    : null;
  const story = read && describeLoan(read, boughtOn, compoundsPerYear, today);
  return {
    name,
    past: { type: "thing", accountId: known?.accountId, kind, name, boughtOn, price, worthNow: sold ? null : entry.worthNow ?? known?.worthNow ?? null, sold, loan: read?.loan ?? null,
      ...(itsLoan && { loanAccountId: itsLoan.listing.accountId }), ...(read && plan && { plan }) },
    lines: [[`${name}: bought ${sayDay(boughtOn)} for ${formatMoney(price)}`, sold && `sold ${sayDay(sold.on)} for ${formatMoney(sold.price)}`, story && `${itsLoan ? `with ${itsLoan.listing.name},` : "loan of"} ${story.text}`].filter(Boolean).join(", ")],
    facts: story ? { loan: story.facts } : {},
  };
}

function readShares(entry: Entry, what: Kind, { listing, before, today }: Around): Ready {
  const known = before?.type === "shares" ? before : null;
  const symbol = known?.symbol ?? (entry.ticker ?? "").trim().replace(/^\$/, "").toUpperCase();
  if (!symbol) throw ask(entry.name ?? `A ${what}`, "its ticker");
  const currency = entry.currency ?? known?.currency;
  const said = entry.trades ?? [];
  if (!currency && said.some(({ price }) => price !== undefined)) throw ask(symbol, "the currency of its prices, USD or CAD");
  const late = said.find(({ on }) => on > today);
  if (late) throw new PastProblem(`${symbol}: ${late.on} hasn’t happened yet.`);
  const isKnown = (trade: PastShares["trades"][number]) => (known?.trades ?? []).some(({ on, units }) => on === trade.on && Math.abs(units - trade.units) < 1e-9);
  const added = said.map(({ do: side, on, units, price }) => ({ on, units: side === "sell" ? -units : units, price: price ?? null })).filter((trade) => !isKnown(trade));
  if (added.length === 0) throw new PastProblem(said.length > 0 ? `${symbol}: all of those trades are there already.` : `${symbol} needs its trades.`);
  const account = entry.account ?? known?.account ?? "";
  // What's there is in the currency it's priced in. The server turns new ones into that when they come by themselves.
  const isApart = known !== null && known.trades.length > 0 && currency !== undefined && currency !== known.currency;
  if (isApart && listing?.isFed) throw new PastProblem(`${symbol}: the trades that are there are in ${known.currency}. Ask for these prices in ${known.currency}.`);
  const trades = isApart || !known ? added : [...known.trades, ...added].sort((a, b) => a.on.localeCompare(b.on));
  const days = added.map(({ on }) => on).sort();
  const all = [...(known?.trades ?? []), ...added];
  const held = all.reduce((sum, trade) => sum + trade.units, 0);
  const skipped = said.length - added.length;
  return {
    name: symbol,
    past: {
      type: "shares", accountId: isApart ? undefined : known?.accountId, assetId: known?.assetId, kind: what === "coin" ? "crypto" : "stock", symbol,
      name: known?.name ?? entry.name ?? "", account: isApart ? known.account : account, currency: currency ?? "USD", priceNow: null, trades,
    },
    lines: [[
      `${symbol}${account ? ` in ${account}` : ""}: ${count(added.length, "trade")} from ${sayDay(days[0])}${days.length > 1 ? ` to ${sayDay(days[days.length - 1])}` : ""}`,
      `${units.format(Math.round(held * 1e8) / 1e8)} held after all of them`, skipped > 0 && `${skipped} left out that ${skipped === 1 ? "was" : "were"} there already`,
    ].filter(Boolean).join(", ")],
    facts: { tradesAdded: added.length, heldAfter: Math.round(held * 1e8) / 1e8, ...(skipped > 0 && { alreadyThere: skipped }) },
  };
}
