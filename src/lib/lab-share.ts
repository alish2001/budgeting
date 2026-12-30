import type { BudgetPlan, Scenario } from "@/types/budget";
import { getNetWorthOutlook } from "@/lib/assets";
import {
  isMonthKey,
  isRecord,
  normalizeAmount,
  normalizeExtra,
  normalizeScenarios,
} from "@/lib/budget-normalize";
import { createId, getTotalIncome } from "@/lib/budget-plan";
import { getDebts, projectLoans, toLoan } from "@/lib/debt";
import {
  buyNow,
  getAnswer,
  hasAmount,
  monthName,
  addMonths,
  nameOf,
  isPurchase,
  saveUpFor,
  simulate,
  toMoney,
  type SimulationInput,
} from "@/lib/lab";
import { tintOf } from "@/lib/lab-colors";
import { getStockIn } from "@/lib/stock";
import { getScenarios } from "@/lib/lab-own";
import type { Loan } from "@/lib/loan";
import {
  getMonthlyContribution,
  getMonthlySpending,
  MAX_ANNUAL_RATE,
  type Holding,
} from "@/lib/projection";
import { fromShareCode, toShareCode, toShareUrl } from "@/lib/share-code";
import { formatWholeMoney } from "@/lib/utils";

// ---------------------------------------------------------------------------
// What Lab needs to know about a plan
// ---------------------------------------------------------------------------

type Projection = Omit<SimulationInput, "scenarios" | "months" | "thisMonth">;

export interface LabWorth {
  projection: Projection;
  /** Some of it earns less than `annualReturn`. */
  hasCash: boolean;
}

/** Everything a simulation stands on: totals, never the plan's own items. */
export interface LabBasis {
  /** The month it counts from, as "YYYY-MM". */
  month: string;
  income: number;
  spending: number;
  saved: number;
  left: number;
  /** Null in a shared simulation when its sender kept their net worth private. */
  worth: LabWorth | null;
}

/** As far ahead as anything looks. */
const LONGEST_PROJECTION = 720;

function getMonthTotals(plan: BudgetPlan) {
  const { saved, unplanned } = getMonthlyContribution(plan);
  return { income: getTotalIncome(plan), spending: getMonthlySpending(plan), saved, left: unplanned };
}

export function getLabBasis(plan: BudgetPlan, month: string): LabBasis & { worth: LabWorth } {
  const { netWorth, lockedIn } = getNetWorthOutlook(plan, LONGEST_PROJECTION);
  return {
    month,
    ...getMonthTotals(plan),
    worth: { projection: { ...netWorth, lockedIn }, hasCash: hasCash(plan) },
  };
}

function hasCash(plan: BudgetPlan): boolean {
  return plan.settings.assets?.some((asset) => asset.kind === "cash") ?? false;
}

/** Without a net worth, only what the scenarios themselves cost can be worked out. */
export function getProjection(basis: LabBasis, months: number): Omit<SimulationInput, "scenarios"> {
  const projection = basis.worth?.projection ?? { start: 0, monthly: 0, annualReturn: 0 };
  return { ...projection, months, thisMonth: basis.month };
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

interface LabShare {
  v: 1;
  month: string;
  income: number;
  spending: number;
  saved: number;
  left: number;
  scenarios: unknown[];
  /** Only when the sender chose to include it. Nothing in it is named. */
  worth?: {
    start: number;
    monthly: number;
    lockedIn: number;
    annualReturn: number;
    annualInflation: number;
    holdings: Holding[];
    debts: Loan[];
    /** What vests after tax, by month from now. No shares, prices or names. */
    stock?: [month: number, amount: number][];
    keepsUnplanned: boolean;
    hasCash: boolean;
  };
}

/** Things that grow alike become one figure, which says less about each. */
function mergeHoldings(holdings: Holding[]): Holding[] {
  const merged = new Map<string, Holding>();
  for (const holding of holdings) {
    const key = `${holding.annualRate}:${holding.isReachable}`;
    const value = holding.value + (merged.get(key)?.value ?? 0);
    merged.set(key, { ...holding, value });
  }
  return [...merged.values()];
}

/** The scenarios that are switched on, with just the totals their results need. */
export function encodeLabShare(
  plan: BudgetPlan,
  month: string,
  { includesWorth }: { includesWorth: boolean },
): string {
  const all = plan.scenarios ?? [];
  const { netWorth, lockedIn } = getNetWorthOutlook(plan, 0);
  const { annualInflation } = netWorth;
  const scenarios = getShareable(plan).map((scenario) => ({
    // A salary and what someone holds stay here: only what they come to goes in
    ...(isPurchase(scenario) ? scenario : toMoney(scenario, { thisMonth: month, annualInflation })),
    id: undefined,
    isOff: undefined,
    label: nameOf(scenario),
    // Its place in the list may be what gave it its colour
    tint: Math.round(tintOf(scenario, all.findIndex(({ id }) => id === scenario.id)) * 1000) / 1000,
  }));
  const share: LabShare = { v: 1, month, ...getMonthTotals(plan), scenarios };
  if (includesWorth) {
    const stock = getStockIn(plan, month).map(([at, amount]): [number, number] => [at, Math.round(amount)]);
    share.worth = {
      start: netWorth.start,
      monthly: netWorth.monthly,
      lockedIn,
      annualReturn: netWorth.annualReturn,
      annualInflation: netWorth.annualInflation ?? 0,
      holdings: mergeHoldings(netWorth.holdings ?? []),
      debts: getDebts(plan)
        .map((item) => toLoan(item, month)),
      ...(stock.length > 0 && { stock }),
      keepsUnplanned: plan.settings.keepUnplanned !== false,
      hasCash: hasCash(plan),
    };
  }
  return toShareCode(share);
}

export function getLabShareUrl(...args: Parameters<typeof encodeLabShare>): string {
  return toShareUrl("lab", encodeLabShare(...args));
}

export interface SharedLab {
  basis: LabBasis;
  scenarios: Scenario[];
}

const MOST_ENTRIES = 50;

function toNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function toRate(value: unknown): number {
  return Math.min(MAX_ANNUAL_RATE, normalizeAmount(value) ?? 0);
}

function toRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord).slice(0, MOST_ENTRIES) : [];
}

function readTerms({ extra, clearsIn }: Record<string, unknown>): Pick<Loan, "extra" | "clearsIn"> {
  if (isRecord(extra)) {
    const { extra: amount, everyMonths } = normalizeExtra(extra.amount, extra.everyMonths);
    return { extra: { amount, everyMonths } };
  }
  const months = normalizeAmount(clearsIn);
  return months === null ? {} : { clearsIn: Math.max(1, Math.round(months)) };
}

function readWorth(raw: unknown, left: number): LabWorth | null {
  if (!isRecord(raw)) return null;
  const annualInflation = toRate(raw.annualInflation);
  const debts = toRecords(raw.debts).map((debt) => ({
    balance: normalizeAmount(debt.balance) ?? 0,
    annualRate: Math.min(100, normalizeAmount(debt.annualRate) ?? 0),
    payment: normalizeAmount(debt.payment) ?? 0,
    ...readTerms(debt),
  }));
  const loans = projectLoans(debts, {
    months: LONGEST_PROJECTION,
    annualInflation,
    unplanned: left,
    keepsUnplanned: raw.keepsUnplanned !== false,
  });
  const stock = new Map(
    (Array.isArray(raw.stock) ? raw.stock.slice(0, LONGEST_PROJECTION) : []).flatMap((vest) =>
      Array.isArray(vest) ? [[toNumber(vest[0]), normalizeAmount(vest[1]) ?? 0] as const] : [],
    ),
  );
  return {
    hasCash: raw.hasCash === true,
    projection: {
      start: toNumber(raw.start),
      monthly: toNumber(raw.monthly),
      lockedIn: normalizeAmount(raw.lockedIn) ?? 0,
      annualReturn: toRate(raw.annualReturn),
      annualInflation,
      holdings: toRecords(raw.holdings).map((holding) => ({
        value: normalizeAmount(holding.value) ?? 0,
        // A monthly rate times 12, so losing everything is -1200
        annualRate: Math.min(1200, Math.max(-1200, toNumber(holding.annualRate))),
        isReachable: holding.isReachable === true,
      })),
      owedAt: loans.owedAt,
      extraIn: (month) => loans.extraIn(month) + (stock.get(month) ?? 0),
    },
  };
}

/** Null when the code is cut off or isn't a simulation. */
export function decodeLabShare(code: string): SharedLab | null {
  try {
    const raw = fromShareCode(code);
    if (!isRecord(raw) || raw.v !== 1 || !isMonthKey(raw.month)) return null;
    const scenarios = normalizeScenarios(toRecords(raw.scenarios));
    if (!scenarios) return null;
    const left = toNumber(raw.left);
    return {
      // Ids are only good on the device they were made on
      scenarios: scenarios.map((scenario) => ({ ...scenario, id: createId() })),
      basis: {
        month: raw.month,
        income: normalizeAmount(raw.income) ?? 0,
        spending: normalizeAmount(raw.spending) ?? 0,
        saved: normalizeAmount(raw.saved) ?? 0,
        left,
        worth: readWorth(raw.worth, left),
      },
    };
  } catch {
    return null;
  }
}

/** Someone else's scenario as one of your own: saving up for it goes by your money. */
export function adoptScenario(scenario: Scenario, left: number, thisMonth: string): Scenario {
  const own = { ...scenario, id: createId() };
  if (!isPurchase(own) || !own.savingUp) return own;
  const now = buyNow(own);
  return left > 0 ? saveUpFor(now, left, thisMonth, own.savingUp.share) : now;
}

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

/** "New car and Lake house", or "New car and 2 more". */
export function nameAll(scenarios: Scenario[]): string {
  const names = scenarios.map(nameOf);
  if (names.length <= 2) return names.join(" and ");
  return `${names[0]} and ${names.length - 1} more`;
}

/** Whether there is anything to share. */
export function getShareable(plan: BudgetPlan): Scenario[] {
  return getScenarios(plan).filter((scenario) => !scenario.isOff && hasAmount(scenario));
}

/** The simulation as a message you could text to a friend. */
export function describeSimulation(
  plan: BudgetPlan,
  month: string,
  { includesWorth }: { includesWorth: boolean },
): string {
  const scenarios = getShareable(plan);
  const basis = getLabBasis(plan, month);
  const { left } = basis;
  const { monthlyChange, shortfall } = simulate({ ...getProjection(basis, 120), scenarios });
  const answer = getAnswer(scenarios, left, monthlyChange, "I");
  const then = left + monthlyChange;
  return [
    `What if… ${nameAll(scenarios)}?`,
    `${answer.label}: ${formatWholeMoney(answer.amount)}`,
    answer.detail,
    answer.label === "Total cost" && Math.abs(monthlyChange) > 0.5
      ? then < 0
        ? `Short ${formatWholeMoney(-then)} each month`
        : `Left over each month: ${formatWholeMoney(left)} → ${formatWholeMoney(then)}`
      : null,
    includesWorth && shortfall
      ? `${formatWholeMoney(shortfall.amount)} more than I’d have by ${monthName(addMonths(month, shortfall.month))}`
      : null,
  ]
    .filter((line) => line !== null)
    .join("\n");
}
