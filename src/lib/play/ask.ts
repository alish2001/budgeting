import { addMonths, getCost, getMonthsToSave, guessTemplate, monthName, saveUpFor, summarizeLoan } from "@/lib/lab";
import { LEDGER, MONTHS, PERSON, SAMPLE_TODAY, mentions, sum } from "@/lib/play/ledger";
import { formatWholeMoney } from "@/lib/utils";
import type { PurchaseScenario } from "@/types/budget";

/**
 * Turns a sentence into something the app can work out. Simple rules stand in
 * for the AI here. The point holds either way: words become a question with
 * fields, and the app's own maths answers it.
 */

export type Way = "now" | "save" | "finance";

export interface Buy {
  kind: "buy";
  label: string;
  /** 0 until someone says. */
  price: number;
  way: Way;
  months: number;
  annualRate: number;
  downPayment: number;
  /** Percent of what's left over that goes toward it. */
  share: number;
}

export interface Change {
  kind: "change";
  label: string;
  /** A month. Negative when it costs. */
  amount: number;
}

export interface Spend {
  kind: "spend";
  /** "" for everything. */
  word: string;
}

export type Question = Buy | Change | Spend;

const NUMBER = String.raw`\$?\s?(\d[\d,]*(?:\.\d+)?)\s?(k|grand|thousand)?\b`;

function toAmount(digits: string, unit?: string): number {
  return Number(digits.replace(/,/g, "")) * (unit ? 1000 : 1);
}

interface Terms {
  rest: string;
  months?: number;
  annualRate?: number;
  downPayment?: number;
  amount?: number;
}

/** Takes the figures out one by one, so "over 24 months" is never a price. */
function readTerms(text: string): Terms {
  let rest = ` ${text.replace(/[?!]+/g, " ")} `;
  const take = (pattern: RegExp) => {
    const match = rest.match(pattern);
    if (match) rest = rest.replace(match[0], " ");
    return match;
  };
  const rate = take(/(?:at|with)?\s*(\d+(?:\.\d+)?)\s?(?:%|percent)(?:\s(?:interest|apr))?/i);
  const free = !rate && take(/(?:with\s)?(?:interest[- ]free|(?:no|zero) interest)/i);
  const term = take(/(?:over|for|in)?\s*(?:the next\s)?\b(\d+)[\s-]?(months?|mos?|years?|yrs?)\b/i);
  const down =
    take(new RegExp(String.raw`(?:with|put(?:ting)?)?\s*${NUMBER}\s*(?:down|up ?front)(?: payment)?`, "i"));
  const amount = take(new RegExp(NUMBER, "i"));
  return {
    rest: rest.replace(/\s+/g, " ").trim(),
    ...(term && { months: Number(term[1]) * (/^y/i.test(term[2]) ? 12 : 1) }),
    ...(rate ? { annualRate: Number(rate[1]) } : free ? { annualRate: 0 } : {}),
    ...(down && { downPayment: toAmount(down[1], down[2]) }),
    ...(amount && { amount: toAmount(amount[1], amount[2]) }),
  };
}

const CARS = /\b(car|truck|suv|van|motorbike|motorcycle)\b/i;
const SMALL_WORDS = /^(?:a|an|the|some|my|new|for|on|of|to|cash|it|that|this|one)\s+/i;

function readLabel(rest: string): string {
  const after = rest.match(/\b(?:buy|get|afford|finance|purchase|book|pay|take|spend)\b\s*(.*)$/i)?.[1] ?? "";
  let label = after.replace(/\b(?:today|now|outright|in full|cash|please|over|at|with|and|instead|right now)\b/gi, " ").replace(/[.,]/g, " ");
  label = label.replace(/\s+/g, " ").trim();
  while (SMALL_WORDS.test(label)) label = label.replace(SMALL_WORDS, "");
  label = label.replace(/\s+(?:for|on|of|to|that|costs?)$/i, "").trim();
  if (/^(?:a|an|the|it|that|this|one)?$/i.test(label)) return "";
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Whichever leaves the most comfortable month. Only where to start: all three are a tap away. */
export function pickWay(price: number): Way {
  if (PERSON.cash - price >= PERSON.spending * 2) return "now";
  return (getMonthsToSave(price, PERSON.left) ?? Infinity) <= 24 ? "save" : "finance";
}

function readWay(text: string): Way | undefined {
  if (/\b(wait|save|saving|later)\b/i.test(text)) return "save";
  if (/\b(financ\w*|loan|borrow|instal\w*|monthly|payments?)\b/i.test(text)) return "finance";
  if (/\b(in full|outright|cash|today|right now|pay now)\b/i.test(text)) return "now";
}

/** Null when it can't be worked out, which the sample says out loud. */
export function readQuestion(text: string, current?: Question | null): Question | null {
  const terms = readTerms(text);
  const { amount, months, annualRate, downPayment } = terms;

  const isPay = /\b(pay ?cut|raise|promotion|salary|earn(?:ed|ing)?|paid)\b/i.test(text);
  const isMonthly = /\b(a month|per month|monthly|every month|each month|\/mo)\b/i.test(text);
  const goesUp = /\b(goes up|went up|increases?|more|extra)\b/i.test(text);
  if (isPay || ((goesUp || isMonthly) && !/\b(buy|financ|spend|spent)/i.test(text) && amount)) {
    const size = amount ?? (annualRate ? (PERSON.income * annualRate) / 100 : 0);
    if (size > 0) {
      const isGain = /\b(raise|promotion|earn(?:ed|ing)?|paid)\b/i.test(text) && !/\b(cut|less|lose|lost)\b/i.test(text);
      const what = /\brent\b/i.test(text) ? "Rent goes up" : isGain ? "A raise" : isPay ? "A pay cut" : "A new monthly cost";
      return { kind: "change", label: what, amount: isGain ? size : -size };
    }
  }

  if (/\b(how much|spend|spent|spending|cost me|usually)\b/i.test(text) && !amount) {
    const known: string[] = text.toLowerCase().match(/[a-z’'-]+/g) ?? [];
    const word =
      known.find((said, index) => {
        const pair = `${said} ${known[index + 1]}`;
        return LEDGER.some(({ shop }) => shop.part.toLowerCase() === pair);
      });
    const phrase = word ? `${word} ${known[known.indexOf(word) + 1]}` : known.find((said) => said.length > 2 && !/^(out|the|for|gets|day|city)$/.test(said) && LEDGER.some(({ shop }) => mentions(shop, said)));
    if (phrase) return { kind: "spend", word: phrase };
    return /\b(on|for)\s+\w+/i.test(text) && !/\b(everything|total|all|month|really)\s*$/i.test(terms.rest) ? null : { kind: "spend", word: "" };
  }

  const way = readWay(text);
  const label = readLabel(terms.rest);
  const buys = /\b(buy|get|afford|finance|purchase|book)\b/i.test(text) && label !== "";
  if (!buys && current?.kind === "buy") {
    if (!way && amount === undefined && months === undefined && annualRate === undefined && downPayment === undefined) return null;
    const pays = months !== undefined || annualRate !== undefined || downPayment !== undefined ? "finance" : undefined;
    const price = amount ?? current.price;
    return {
      ...current,
      price,
      way: way ?? pays ?? current.way,
      months: clampMonths(months ?? current.months),
      annualRate: annualRate ?? current.annualRate,
      downPayment: Math.min(downPayment ?? current.downPayment, price),
    };
  }
  if (!buys) {
    if (current?.kind === "change" && amount) return { ...current, amount: Math.sign(current.amount) * amount };
    return null;
  }

  const isCar = CARS.test(label);
  const isHome = guessTemplate(label) === "home";
  const price = amount ?? 0;
  const pays = months !== undefined || annualRate !== undefined || downPayment !== undefined ? "finance" : undefined;
  return {
    kind: "buy",
    label,
    price,
    way: way ?? pays ?? pickWay(price),
    months: clampMonths(months ?? (isHome ? 300 : isCar ? 60 : 12)),
    annualRate: annualRate ?? (isHome ? 5 : isCar ? 6.5 : 10),
    downPayment: Math.min(downPayment ?? 0, price),
    share: 100,
  };
}

const clampMonths = (months: number) => Math.min(360, Math.max(1, months));

// ---------------------------------------------------------------------------
// Answers, worked out with Lab's own maths
// ---------------------------------------------------------------------------

export interface Path {
  way: Way;
  title: string;
  /** Money to hand at the end of each month, starting today. */
  money: number[];
  /** Months in which something is paid. */
  payments: number[];
  figure: string;
  answer: string;
  detail: string;
}

export function toScenario({ label, price, months, annualRate, downPayment }: Buy): PurchaseScenario {
  return {
    id: "ask",
    kind: "purchase",
    label,
    price,
    startMonth: SAMPLE_TODAY.month,
    loan: { downPayment, annualRate, months },
  };
}

export function getHorizon(question: Buy): number {
  const wait = getMonthsToSave(question.price, (PERSON.left * question.share) / 100) ?? 0;
  return Math.min(120, Math.max(12, Math.ceil((Math.max(wait, question.months) + 3) / 6) * 6));
}

const inMonths = (count: number) => `${count} ${count === 1 ? "month" : "months"}`;

export function getPaths(question: Buy): Path[] {
  const { price, months, downPayment, share } = question;
  const { left, cash, spending } = PERSON;
  const horizon = getHorizon(question);
  const moneyAt = (paidBy: (month: number) => number) =>
    Array.from({ length: horizon + 1 }, (_, month) => cash + left * month - paidBy(month));

  const financed = toScenario(question);
  const { payment } = summarizeLoan(financed, financed.loan!);
  const { interest } = getCost(financed);
  const saved = saveUpFor(financed, left, SAMPLE_TODAY.month, share);
  const wait = getMonthsToSave(price, (left * share) / 100) ?? 1;
  const cushion = (cash - price) / spending;
  const covers = cash >= price;

  return [
    {
      way: "now",
      title: "Pay today",
      figure: formatWholeMoney(price),
      money: moneyAt(() => price),
      payments: [0],
      answer: covers ? (cushion >= 1 ? "Yes, today." : "Yes, just about.") : "Not in one go today.",
      detail: covers
        ? `It leaves ${formatWholeMoney(cash - price)} in savings, ${cushion < 1 ? "less than a month" : `about ${inMonths(Math.round(cushion))}`} of spending.`
        : `You have ${formatWholeMoney(cash)} to hand, so it’s ${formatWholeMoney(price - cash)} away.`,
    },
    {
      way: "save",
      title: "Save up",
      figure: inMonths(wait),
      money: moneyAt((month) => (month >= wait ? price : 0)),
      payments: [Math.min(wait, horizon)],
      answer: wait <= 60 ? `Yes, by ${monthName(saved.startMonth)}.` : `In about ${Math.round(wait / 12)} years.`,
      detail: `Paid from what’s left over each month. Savings stay where they are, and there’s no interest.`,
    },
    {
      way: "finance",
      title: "Finance it",
      figure: `${formatWholeMoney(payment)}/mo`,
      money: moneyAt((month) => downPayment + payment * Math.min(month, months)),
      payments: Array.from({ length: Math.min(months, horizon) }, (_, index) => index + 1),
      answer: payment <= left ? `Yes, at ${formatWholeMoney(payment)} a month.` : "Not on this loan.",
      detail:
        payment <= left
          ? `Yours now, with ${formatWholeMoney(left - payment)} still left over each month. ${interest > 0.5 ? `It costs ${formatWholeMoney(interest)} more than paying in full.` : "It costs nothing extra."}`
          : `The payment is ${formatWholeMoney(payment - left)} a month more than what’s left over. A longer loan or a down payment brings it closer.`,
    },
  ];
}

export function getWorking(question: Buy): [string, string][] {
  const scenario = toScenario(question);
  const { interest, total } = getCost(scenario);
  const wait = getMonthsToSave(question.price, (PERSON.left * question.share) / 100) ?? 1;
  const base: [string, string][] = [
    ["Price", formatWholeMoney(question.price)],
    ["Left over in a normal month", formatWholeMoney(PERSON.left)],
    ["In savings today", formatWholeMoney(PERSON.cash)],
  ];
  if (question.way === "save") {
    return [...base, ["Set aside each month", formatWholeMoney((PERSON.left * question.share) / 100)], ["Ready", monthName(addMonths(SAMPLE_TODAY.month, wait))]];
  }
  if (question.way === "finance") {
    return [
      ...base,
      ["Paid up front", formatWholeMoney(question.downPayment)],
      ["Loan", `${question.months} months at ${question.annualRate}%`],
      ["Interest", formatWholeMoney(interest)],
      ["Total", formatWholeMoney(total)],
    ];
  }
  return [...base, ["Left in savings", formatWholeMoney(Math.max(0, PERSON.cash - question.price))]];
}

export interface SpendAnswer {
  title: string;
  months: { month: string; amount: number }[];
  average: number;
  low: number;
  high: number;
  parts: { name: string; amount: number }[];
}

/** Only full months count, so today's half of one doesn't drag the average down. */
export function getSpending({ word }: Spend): SpendAnswer {
  const matching = LEDGER.filter(({ shop }) => !word || mentions(shop, word) || shop.part.toLowerCase() === word);
  const full = MONTHS.filter((month) => month !== SAMPLE_TODAY.month);
  const months = full.map((month) => ({ month, amount: sum(matching.filter((purchase) => purchase.month === month)) }));
  const amounts = months.map(({ amount }) => amount);
  const parts = new Map<string, number>();
  const isBroad = new Set(matching.map(({ shop }) => shop.part)).size > 1;
  for (const { shop, amount, month } of matching) {
    if (month === SAMPLE_TODAY.month) continue;
    const name = word ? (isBroad ? shop.part : shop.name) : shop.kind;
    parts.set(name, (parts.get(name) ?? 0) + amount / full.length);
  }
  return {
    title: word ? word.charAt(0).toUpperCase() + word.slice(1) : "Everything",
    months,
    average: amounts.reduce((total, amount) => total + amount, 0) / full.length,
    low: Math.min(...amounts),
    high: Math.max(...amounts),
    parts: [...parts].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount).slice(0, 5),
  };
}
