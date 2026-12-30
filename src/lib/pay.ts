import type { BudgetLineItem, BudgetPlan, FromPay, IncomeItem, PayDetails, SharesHeld } from "@/types/budget";
import {
  createCategory,
  createId,
  getCategoriesInTreeOrder,
  isSavingsCategory,
  nextItemSortOrder,
} from "@/lib/budget-plan";
import {
  calculateSalary,
  RRSP_LIMIT,
  RRSP_SHARE_OF_INCOME,
  TAXED_SHARE_OF_GAIN,
  TAXED_SHARE_OF_OPTIONS,
  type RegionCode,
  type SalaryBreakdown,
} from "@/lib/canada-tax";

export interface MonthlyPay {
  takeHome: number;
  ownRrsp: number;
  employerRrsp: number;
  /** Everything that reaches you: take-home plus both RRSP contributions. */
  total: number;
}

const toCents = (amount: number) => Math.round(amount * 100) / 100;

export function getYearlyRrsp(pay: PayDetails): { own: number; employer: number } {
  return {
    own: (pay.gross * pay.ownRrspPercent) / 100,
    employer: (pay.gross * pay.employerRrspPercent) / 100,
  };
}

export function getYearlyPay(pay: PayDetails): SalaryBreakdown {
  const { own, employer } = getYearlyRrsp(pay);
  return calculateSalary({
    gross: pay.gross,
    region: pay.region,
    ownRrsp: own,
    employerRrsp: employer,
  });
}

export function getMonthlyPay(pay: PayDetails): MonthlyPay {
  const { own, employer } = getYearlyRrsp(pay);
  const takeHome = toCents(Math.max(0, getYearlyPay(pay).takeHome) / 12);
  const ownRrsp = toCents(own / 12);
  const employerRrsp = toCents(employer / 12);
  return { takeHome, ownRrsp, employerRrsp, total: toCents(takeHome + ownRrsp + employerRrsp) };
}

/** Tax, and CPP and EI where they apply, on a year's gain from company stock on top of pay. */
export function getTaxOnShares(pay: PayDetails, holds: SharesHeld, gain: number): number {
  if (gain <= 0) return 0;
  const { own, employer } = getYearlyRrsp(pay);
  const salary = { gross: pay.gross, region: pay.region, ownRrsp: own, employerRrsp: employer };
  const before = calculateSalary(salary).takeHome;
  if (holds === "units") {
    return gain - (calculateSalary({ ...salary, gross: pay.gross + gain }).takeHome - before);
  }
  const { federal, regional, quebec } = TAXED_SHARE_OF_OPTIONS;
  const share =
    holds === "options"
      ? { federal, regional: pay.region === "QC" ? quebec : regional }
      : { federal: TAXED_SHARE_OF_GAIN, regional: TAXED_SHARE_OF_GAIN };
  const otherTaxable = { federal: gain * share.federal, regional: gain * share.regional };
  return before - calculateSalary({ ...salary, otherTaxable }).takeHome;
}

/** The yearly salary before tax that leaves this much a month, to the nearest $100. */
export function estimateGross(takeHome: number, region: RegionCode): number {
  if (takeHome <= 0) return 0;
  const yearly = takeHome * 12;
  // Take-home only ever rises with pay, and is always at least 40% of it
  let low = yearly;
  let high = yearly * 2.5;
  for (let step = 0; step < 40; step += 1) {
    const middle = (low + high) / 2;
    if (calculateSalary({ gross: middle, region }).takeHome < yearly) low = middle;
    else high = middle;
  }
  return Math.round(low / 100) * 100;
}

/** An income as a salary before tax, worked back from take-home where that's all there is. */
export interface Salary {
  incomeId?: string;
  label: string;
  pay: PayDetails;
  isEstimated?: boolean;
  /** What it was worked back from, a month. */
  takeHome?: number;
}

export function toSalary({ id, label, amount, pay }: IncomeItem, region = guessRegion()): Salary {
  if (pay) return { incomeId: id, label, pay };
  const gross = estimateGross(amount, region);
  return {
    incomeId: id,
    label,
    pay: { country: "CA", region, gross, ownRrspPercent: 0, employerRrspPercent: 0 },
    isEstimated: true,
    takeHome: amount,
  };
}

/** Yearly RRSP contributions past what this salary makes room for, or 0. */
export function getRrspExcess(pay: PayDetails): number {
  const { own, employer } = getYearlyRrsp(pay);
  return Math.max(0, own + employer - Math.min(RRSP_LIMIT, pay.gross * RRSP_SHARE_OF_INCOME));
}

/** Monthly RRSP contributions that come straight out of salaries. */
export function getPayrollSavings(plan: BudgetPlan): number {
  return plan.budgetItems
    .filter((item) => item.fromPay)
    .reduce((sum, item) => sum + item.amount, 0);
}

function findSavingsCategoryId(plan: BudgetPlan): string | null {
  return (
    getCategoriesInTreeOrder(plan).find(({ category }) => isSavingsCategory(plan, category.id))
      ?.category.id ?? null
  );
}

/** Makes sure RRSP lines have a category that counts as savings to go in. */
export function withSavingsCategory(plan: BudgetPlan): BudgetPlan {
  if (findSavingsCategoryId(plan) !== null) return plan;
  return { ...plan, categories: [...plan.categories, createCategory(plan, "Savings")] };
}

const PART_LABELS: Record<FromPay["part"], string> = {
  own: "RRSP",
  employer: "RRSP employer match",
};

/**
 * Keeps salaries and the lines that come out of them in step: the income item's
 * amount, and one savings line per RRSP contribution. Everything else in the app
 * can then treat both as ordinary items. Returns the same plan if nothing moved.
 */
export function syncPay(plan: BudgetPlan): BudgetPlan {
  if (!plan.incomeItems.some((item) => item.pay) && !plan.budgetItems.some((item) => item.fromPay)) {
    return plan;
  }

  let changed = false;
  const kept = new Set<string>();
  const updatedAmounts = new Map<string, number>();
  const added: BudgetLineItem[] = [];

  const incomeItems = plan.incomeItems.map((income) => {
    if (!income.pay) return income;
    const monthly = getMonthlyPay(income.pay);
    const amounts = { own: monthly.ownRrsp, employer: monthly.employerRrsp };

    for (const part of ["own", "employer"] as const) {
      if (amounts[part] <= 0) continue;
      const existing = plan.budgetItems.find(
        (item) => item.fromPay?.incomeId === income.id && item.fromPay.part === part,
      );
      if (existing) {
        kept.add(existing.id);
        if (existing.amount !== amounts[part]) updatedAmounts.set(existing.id, amounts[part]);
        continue;
      }
      const categoryId = findSavingsCategoryId(plan);
      added.push({
        id: createId(),
        label: PART_LABELS[part],
        amount: amounts[part],
        categoryId,
        sortOrder: nextItemSortOrder(plan, categoryId) + added.length,
        fromPay: { incomeId: income.id, part },
      });
    }

    if (income.amount === monthly.total) return income;
    changed = true;
    return { ...income, amount: monthly.total };
  });

  const budgetItems = plan.budgetItems
    .filter((item) => !item.fromPay || kept.has(item.id))
    .map((item) => {
      const amount = updatedAmounts.get(item.id);
      return amount === undefined ? item : { ...item, amount };
    })
    .concat(added);

  if (
    !changed &&
    added.length === 0 &&
    updatedAmounts.size === 0 &&
    budgetItems.length === plan.budgetItems.length
  ) {
    return plan;
  }
  return { ...plan, incomeItems, budgetItems };
}

const REGION_BY_TIME_ZONE: Record<string, RegionCode> = {
  "America/Toronto": "ON",
  "America/Thunder_Bay": "ON",
  "America/Nipigon": "ON",
  "America/Rainy_River": "ON",
  "America/Atikokan": "ON",
  "America/Montreal": "QC",
  "America/Blanc-Sablon": "QC",
  "America/Vancouver": "BC",
  "America/Dawson_Creek": "BC",
  "America/Fort_Nelson": "BC",
  "America/Creston": "BC",
  "America/Edmonton": "AB",
  "America/Regina": "SK",
  "America/Swift_Current": "SK",
  "America/Winnipeg": "MB",
  "America/Halifax": "NS",
  "America/Glace_Bay": "NS",
  "America/Moncton": "NB",
  "America/St_Johns": "NL",
  "America/Goose_Bay": "NL",
  "America/Whitehorse": "YT",
  "America/Dawson": "YT",
  "America/Yellowknife": "NT",
  "America/Inuvik": "NT",
  "America/Iqaluit": "NU",
  "America/Rankin_Inlet": "NU",
  "America/Cambridge_Bay": "NU",
};

/**
 * A first guess at the province from the device's time zone, which needs no
 * permission and sends nothing anywhere. Some provinces share a zone (Quebec
 * reports Toronto), so the choice always stays visible.
 */
export function guessRegion(
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): RegionCode {
  return REGION_BY_TIME_ZONE[timeZone] ?? "ON";
}
