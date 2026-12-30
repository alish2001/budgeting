import type { Asset, AssetKind, BudgetPlan, BudgetPlanSettings } from "@/types/budget";
import { getDebtProjection, getTotalOwed } from "@/lib/debt";
import {
  DEFAULT_ANNUAL_INFLATION,
  DEFAULT_ANNUAL_RETURN,
  getMonthlyContribution,
  projectNetWorth,
  type Holding,
  type ProjectionInput,
} from "@/lib/projection";
import { getStockIn } from "@/lib/stock";

/** In the order they're listed, from easiest to spend to hardest. */
export const ASSET_KINDS: Record<AssetKind, { label: string; examples: string }> = {
  cash: { label: "Cash", examples: "chequing, savings" },
  invested: { label: "Investments", examples: "TFSA, stocks, funds" },
  retirement: { label: "Retirement", examples: "RRSP, pension" },
  home: { label: "Property", examples: "home, cottage" },
  vehicle: { label: "Vehicles", examples: "car, bike" },
  other: { label: "Something else", examples: "art, a loan to a friend" },
};
export const ASSET_KIND_ORDER = Object.keys(ASSET_KINDS) as AssetKind[];

export function isAssetKind(value: unknown): value is AssetKind {
  return typeof value === "string" && Object.hasOwn(ASSET_KINDS, value);
}

/** Things rather than money: worth something, but you don't live off them. */
const THINGS: readonly AssetKind[] = ["home", "vehicle", "other"];

/** Short-term rate in FP Canada's 2026 Projection Assumption Guidelines. */
const CASH_RATE = 2.4;
/** The same guidelines have homes rise this much faster than prices. */
const HOME_RATE_ABOVE_INFLATION = 1;
/** About what Canadian Black Book measured for 2024 (15.5%). */
const VEHICLE_RATE = -15;

type RateSettings = Pick<BudgetPlanSettings, "annualReturn" | "annualInflation">;

/** Yearly change to expect from a kind of asset, in percent, before inflation. */
export function getUsualRate(
  kind: AssetKind,
  { annualReturn = DEFAULT_ANNUAL_RETURN, annualInflation = DEFAULT_ANNUAL_INFLATION }: RateSettings,
): number {
  switch (kind) {
    case "cash":
      return CASH_RATE;
    case "invested":
    case "retirement":
      return annualReturn;
    case "home":
      // Adding decimals leaves dust like 3.1000000000000005.
      return Math.round((annualInflation + HOME_RATE_ABOVE_INFLATION) * 100) / 100;
    case "vehicle":
      return VEHICLE_RATE;
    case "other":
      return annualInflation;
  }
}

/** "+5% a year", using what's usual for its kind unless it has a rate of its own. */
export function describeRate(asset: Pick<Asset, "kind" | "annualRate">, settings: RateSettings): string {
  const rate = asset.annualRate ?? getUsualRate(asset.kind, settings);
  return rate === 0 ? "Holds its value" : `${rate > 0 ? "+" : "−"}${Math.abs(rate)}% a year`;
}

const KIND_HINTS: [AssetKind, RegExp][] = [
  ["retirement", /\b(rrsps?|rrif|lira|pension|retirement|401k|ira|dpsp)\b/i],
  ["invested", /\b(tfsa|fhsa|resp|stocks?|shares|etfs?|funds?|crypto|bitcoin|invest\w*|brokerage|portfolio)\b/i],
  ["vehicle", /\b(car|truck|suv|van|motorcycle|motorbike|bike|boat|rv)\b/i],
  ["cash", /\b(cash|che?quing|checking|savings?|hisa|gics?|emergency|bank)\b/i],
  ["home", /\b(home|house|condo|apartment|townhouse|cottage|cabin|property|land)\b/i],
];

/** Knows the kind from a name like "TFSA" or "Condo", or null if it can't tell. */
export function guessAssetKind(name: string): AssetKind | null {
  return KIND_HINTS.find(([, pattern]) => pattern.test(name))?.[0] ?? null;
}

export function getAssets(plan: BudgetPlan): Asset[] {
  return [...(plan.settings.assets ?? [])].sort(
    (a, b) =>
      ASSET_KIND_ORDER.indexOf(a.kind) - ASSET_KIND_ORDER.indexOf(b.kind) || b.value - a.value,
  );
}

/** The part of a net worth typed in as one figure that no asset accounts for. */
export function getUnlisted(plan: BudgetPlan): number {
  return plan.settings.currentNetWorth ?? 0;
}

export function getTotalOwned(plan: BudgetPlan): number {
  return getAssets(plan).reduce((sum, asset) => sum + asset.value, getUnlisted(plan));
}

export function getNetWorth(plan: BudgetPlan): number {
  return getTotalOwned(plan) - getTotalOwed(plan);
}

function isMoney(asset: Pick<Asset, "kind">): boolean {
  return !THINGS.includes(asset.kind);
}

export function toHolding(asset: Omit<Asset, "id" | "label">, settings: RateSettings): Holding {
  const rate = asset.annualRate ?? getUsualRate(asset.kind, settings);
  return {
    value: asset.value,
    // Accounts quote a rate that compounds monthly. For a home or a car, "3% a
    // year" means exactly that after a year.
    annualRate: isMoney(asset) ? rate : ((1 + rate / 100) ** (1 / 12) - 1) * 1200,
    isReachable: asset.kind === "cash" || asset.kind === "invested",
  };
}

type Outlook = Omit<ProjectionInput, "months">;

export interface NetWorthOutlook {
  /** Everything you own, less what you owe. */
  netWorth: Outlook;
  /**
   * Savings and investments, without homes, cars and the like. Debts count only
   * as far as those things don't cover them.
   */
  money: Outlook;
  /** Money you could spend this week: no RRSP, and nothing taken off for debts. */
  reachable: Outlook;
  /** How much of what's saved each month goes somewhere out of reach. */
  lockedIn: number;
}

/** What the plan's assets, savings and debts add up to over time, for `projectNetWorth`. */
export function getNetWorthOutlook(plan: BudgetPlan, months: number): NetWorthOutlook {
  const {
    annualReturn = DEFAULT_ANNUAL_RETURN,
    annualInflation = DEFAULT_ANNUAL_INFLATION,
  } = plan.settings;
  const { owedAt, extraIn: freedAt } = getDebtProjection(plan, months, annualInflation);
  // Stock counts from the day it vests, which is also when it becomes something you own
  const stock = new Map(getStockIn(plan));
  const extraIn = (month: number) => freedAt(month) + (stock.get(month) ?? 0);
  const monthly = getMonthlyContribution(plan).total;
  // RRSP contributions from a salary are saved, but not somewhere you can get at.
  const lockedIn = plan.budgetItems.reduce((sum, item) => sum + (item.fromPay ? item.amount : 0), 0);

  const assets = getAssets(plan);
  const hold = (list: Asset[]) => list.map((asset) => toHolding(asset, plan.settings));
  const base = {
    start: getUnlisted(plan),
    monthly,
    annualReturn,
    annualInflation,
    extraIn,
  };
  const things = projectNetWorth({
    start: 0,
    holdings: hold(assets.filter((asset) => !isMoney(asset))),
    monthly: 0,
    annualReturn,
    annualInflation,
    months,
  });

  const money = hold(assets.filter(isMoney));
  return {
    netWorth: { ...base, holdings: hold(assets), owedAt },
    money: {
      ...base,
      holdings: money,
      owedAt: (month) => Math.max(0, owedAt(month) - (things[month] ?? 0)),
    },
    reachable: {
      ...base,
      holdings: money.filter((holding) => holding.isReachable),
      monthly: monthly - lockedIn,
    },
    lockedIn,
  };
}

/** What the plan says each account is worth, debts below zero. */
export function getWorths(plan: BudgetPlan): { id: string; value: number }[] {
  return [
    ...(plan.settings.assets ?? []).map(({ id, value }) => ({ id, value })),
    ...plan.budgetItems.flatMap(({ id, debt }) => (debt ? [{ id, value: -debt.balance }] : [])),
  ];
}
