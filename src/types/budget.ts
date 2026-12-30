import type { RegionCode } from "@/lib/canada-tax";
import type { CategoryIconId } from "@/lib/category-icons";

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

export interface BudgetItem {
  id: string;
  label: string;
  amount: number;
}

// ---------------------------------------------------------------------------
// Legacy (v2) static category model — retained for seeding defaults,
// onboarding copy, and migrating older persisted/shared data.
// ---------------------------------------------------------------------------

export type CategoryName = "needs" | "wants" | "savings" | "income";
export type SpendingCategoryName = "needs" | "wants" | "savings";

export type TargetPercentages = Record<SpendingCategoryName, number>;

export const CATEGORY_CONFIG: Record<
  CategoryName,
  { targetPercentage: number; color: string; label: string }
> = {
  needs: { targetPercentage: 50, color: "#ef4444", label: "Needs" },
  wants: { targetPercentage: 30, color: "#3b82f6", label: "Wants" },
  savings: { targetPercentage: 20, color: "#22c55e", label: "Savings" },
  income: { targetPercentage: 0, color: "#8b5cf6", label: "Income" },
};

// ---------------------------------------------------------------------------
// v3 dynamic domain model
//
// A BudgetPlan owns three normalized collections keyed by stable IDs:
//   - incomeItems:  income sources (kept separate from spending categories)
//   - categories:   user-defined spending categories (ordered, renameable)
//   - budgetItems:  line items, each pointing at zero or one category
//
// A budget item with categoryId === null is "unassigned" (orphaned). This
// leaves room for the future "budget of budgets" / subcategory work via
// BudgetCategory.parentCategoryId without another migration.
// ---------------------------------------------------------------------------

export type BudgetPlanId = string;
export type BudgetCategoryId = string;
export type BudgetItemId = string;

/** Pseudo-selection ids that are not real category ids. */
export type SpecialSelectionId = "income" | "unassigned" | "unbudgeted";

/** A salary before tax. Take-home and RRSP lines are worked out from it. */
export interface PayDetails {
  /** Room for other countries later. */
  country: "CA";
  region: RegionCode;
  /** Yearly, before anything comes off. */
  gross: number;
  /** RRSP contributions, as a percentage of gross. */
  ownRrspPercent: number;
  employerRrspPercent: number;
  /** Stock on top of the salary. Not part of the income's amount: it comes in lumps, and ends. */
  grants?: StockGrant[];
}

/** Shares promised over time, such as RSUs. Taxed as pay on the day they vest. */
export interface Vesting {
  /** In all, those that already vested included. */
  shares: number;
  /** What one is worth today, in `currency`. */
  price: number;
  currency: "CAD" | "USD";
  /** Canadian dollars for one US dollar. Only with USD. */
  rate?: number;
  /** From the start until the last ones vest. */
  months: number;
  /** Months between two vests. */
  every: number;
  /** Months before the first vest, which brings everything earned until then. 0 for none. */
  cliff: number;
}

export interface StockGrant extends Vesting {
  id: string;
  /** A company or a ticker. */
  name: string;
  /** The month vesting began, as "YYYY-MM". */
  start: string;
  /** A private company's: nothing to sell yet, so no projection counts it. */
  isPrivate?: true;
}

export interface IncomeItem {
  id: string;
  label: string;
  /** With `pay`, this is take-home plus RRSP contributions, kept in step with it. */
  amount: number;
  sortOrder: number;
  pay?: PayDetails;
}

/** Marks a line that comes straight out of a salary rather than being typed in. */
export interface FromPay {
  incomeId: string;
  part: "own" | "employer";
}

/**
 * What is owed on a budget item. The item's amount is what the debt takes out of
 * a normal month; one that takes nothing has no category.
 */
export interface DebtDetails {
  balance: number;
  /** Yearly interest, in percent. */
  annualRate: number;
  /** Unset means the item's amount is paid every month. */
  repayment?: Repayment;
}

export type Repayment =
  /** A card cleared every statement. The item's amount is spending no other item covers. */
  | {
      kind: "statement";
      /** Set by an import, which can't know. Saving the debt's form confirms it. */
      isAssumed?: true;
    }
  /**
   * The interest every month, and `extra` off the balance every so many months.
   * The item's amount is worked out from it: interest plus a month's share of `extra`.
   */
  | { kind: "interest"; extra: number; everyMonths: number }
  /** Everything at once in a month ("YYYY-MM"). The item's amount is set aside until then. */
  | { kind: "once"; month: string };

export interface BudgetCategory {
  id: BudgetCategoryId;
  name: string;
  targetPercentage: number;
  /** Stable hex color. Derived from the design-language palette at creation. */
  colorToken: string;
  /** Set only when chosen by hand; otherwise it follows the name. */
  icon?: CategoryIconId;
  sortOrder: number;
  /** null / undefined = top-level; otherwise the parent category's id. */
  parentCategoryId?: BudgetCategoryId | null;
  /** Set only when chosen by hand; otherwise inferred from the name. */
  kind?: CategoryKind;
  isDefault?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface BudgetLineItem {
  id: BudgetItemId;
  label: string;
  amount: number;
  /** null = unassigned / orphaned. */
  categoryId: BudgetCategoryId | null;
  sortOrder: number;
  fromPay?: FromPay;
  debt?: DebtDetails;
  createdAt?: string;
  updatedAt?: string;
}

/** Whether money in a category is spent, or kept and grows net worth. */
/** A transfer category holds moves between your own accounts, which are neither. */
export type CategoryKind = "spend" | "save" | "transfer";

export const isCategoryKind = (value: unknown): value is CategoryKind =>
  value === "spend" || value === "save" || value === "transfer";

export type AssetKind = "cash" | "invested" | "retirement" | "home" | "vehicle" | "other";

/** Something you own. */
export interface Asset {
  id: string;
  label: string;
  kind: AssetKind;
  /** What it's worth today. */
  value: number;
  /** Yearly change in value, in percent. Unset follows what's usual for its kind. */
  annualRate?: number;
}

export interface BudgetPlanSettings {
  /** What happens to a category's items when the category is deleted. */
  unassignedBehavior: "keep" | "delete";
  /** Projection assumptions. Private: never part of a share link. */
  /** What you own beyond the assets listed below; all of it when there are none. */
  currentNetWorth?: number;
  /** Yours rather than the plan's, so opening another plan keeps them. */
  assets?: Asset[];
  annualReturn?: number;
  annualInflation?: number;
  /** Assume income without a job gets kept. Defaults to true. */
  keepUnplanned?: boolean;
  /** Unset means only when the plan has targets someone chose. */
  showTargets?: boolean;
}

/**
 * A decision being tried out in the Lab. It never touches the plan's own
 * figures. Private: never part of a share link.
 */
export type Scenario = CashScenario | PurchaseScenario | PayScenario | SharesScenario | GrantScenario;

interface ScenarioBase {
  id: string;
  label: string;
  /** The month it happens or starts, as "YYYY-MM". */
  startMonth: string;
  /** Kept in the list but left out of the result. */
  isOff?: boolean;
  /** Its colour, from 0 to 1 along Lab's ramp, settled when it was made. */
  tint?: number;
}

/** Money that comes or goes: a pay cut, a bonus, a new monthly cost. */
export interface CashScenario extends ScenarioBase {
  kind: "cash";
  /** Negative when it costs you. */
  amount: number;
  repeats: "once" | "monthly";
  /** Saved each month on top of `amount`, out of reach. Only a shared raise has it. */
  intoRrsp?: number;
  /** Comes in parts instead of all at once, such as stock that vests. Only a shared grant has it. */
  parts?: CashPart[];
}

export interface CashPart {
  /** Months after the scenario starts. */
  after: number;
  /** Of `amount`, from 0 to 1. */
  share: number;
}

/** A new salary. Tax decides what it does to a month. */
export interface PayScenario extends ScenarioBase {
  kind: "pay";
  /** The new salary: yearly, before tax. */
  gross: number;
  /** Today's, looked up again from the income below whenever Lab opens. */
  pay: PayDetails;
  incomeId?: string;
  /** Worked back from take-home pay, since the plan has no salary before tax. */
  isEstimated?: boolean;
}

export type SharesHeld = "shares" | "options" | "units";

/** Company stock that reaches a price and is sold there. */
export interface SharesScenario extends ScenarioBase {
  kind: "shares";
  /** `units` are RSUs: worth nothing until they vest, then taxed as pay. */
  holds: SharesHeld;
  count: number;
  /** What each share cost, or an option's exercise price. */
  cost: number;
  /** What each is sold for, in today's dollars like any other price. */
  price: number;
  /** What the tax comes on top of. */
  pay: PayDetails;
  incomeId?: string;
  isEstimated?: boolean;
  /** The asset that already counts them, so they aren't counted twice. */
  counted?: CountedAsset;
}

/** More stock that vests, on top of whatever the salary already comes with. */
export interface GrantScenario extends ScenarioBase {
  kind: "grant";
  vesting: Vesting;
  /** What the tax comes on top of, its own grants included. */
  pay: PayDetails;
  incomeId?: string;
  isEstimated?: boolean;
}

export interface CountedAsset {
  assetId: string;
  /** What the plan expects of it, looked up again whenever Lab opens. */
  value: number;
  annualRate: number;
}

/** Something bought, outright or with a loan. */
export interface PurchaseScenario extends ScenarioBase {
  kind: "purchase" | "home";
  price: number;
  /** Unset means paid in full on the day. */
  loan?: ScenarioLoan;
  /** Yearly change in resale value, in percent. Unset means it can't be resold. */
  yearlyValueChange?: number;
  /** Insurance, upkeep, property tax: what owning it costs a month. */
  monthlyCosts?: number;
  /** What it saves a month, such as rent you stop paying. */
  monthlySavings?: number;
  /** Set when it's bought with money left over each month, once there's enough. */
  savingUp?: SavingUp;
}

export interface SavingUp {
  /** Percent of what's left over that goes toward it. */
  share: number;
  /** How it would be bought without waiting. */
  otherwise: { startMonth: string; loan?: ScenarioLoan };
}

export interface ScenarioLoan {
  downPayment: number;
  /** Yearly interest, in percent. */
  annualRate: number;
  months: number;
}

export interface BudgetPlan {
  id: BudgetPlanId;
  name?: string;
  schemaVersion: 3;
  incomeItems: IncomeItem[];
  categories: BudgetCategory[];
  budgetItems: BudgetLineItem[];
  settings: BudgetPlanSettings;
  scenarios?: Scenario[];
  /** Transient UI selection — not persisted as meaningful data. */
  selectedCategoryId: BudgetCategoryId | SpecialSelectionId | null;
  createdAt?: string;
  updatedAt?: string;
}

// ---------------------------------------------------------------------------
// Serialization (sharing / import-export)
// ---------------------------------------------------------------------------

export interface SerializedBudgetItem {
  label: string;
  amount: number;
  // Private: kept in saved plans, never put in a share link.
  pay?: PayDetails;
  debt?: DebtDetails;
  /** `income` is a position in the income list, since the format has no IDs. */
  fromPay?: { income: number; part: FromPay["part"] };
}

/** v3 share payload — IDs are stripped and regenerated on import. */
export interface SerializedCategoryV3 {
  name: string;
  targetPercentage: number;
  items: SerializedBudgetItem[];
}

export interface SerializedBudgetV3 {
  version: 3;
  name?: string;
  income: SerializedBudgetItem[];
  categories: SerializedCategoryV3[];
  unassigned?: SerializedBudgetItem[];
}

/**
 * v4 share payload — like v3 but categories nest via `children`. The share
 * format is ID-less, so nesting (rather than parent references) is what keeps
 * malformed payloads structurally impossible: no orphans, no cycles.
 */
export interface SerializedCategoryV4 {
  name: string;
  targetPercentage: number;
  items: SerializedBudgetItem[];
  kind?: CategoryKind;
  icon?: CategoryIconId;
  /** Left out when it's the one its position gives it anyway. */
  color?: string;
  children?: SerializedCategoryV4[];
}

export interface SerializedBudgetV4 {
  version: 4;
  name?: string;
  income: SerializedBudgetItem[];
  /** Top-level categories only; subcategories nest via `children`. */
  categories: SerializedCategoryV4[];
  unassigned?: SerializedBudgetItem[];
}

/** Legacy v2 share payload (no version field). */
export interface SerializedBudget {
  items: {
    needs: SerializedBudgetItem[];
    wants: SerializedBudgetItem[];
    savings: SerializedBudgetItem[];
    income: SerializedBudgetItem[];
  };
  targets?: {
    needs: number;
    wants: number;
    savings: number;
  };
}

export type AnySerializedBudget =
  | SerializedBudgetV4
  | SerializedBudgetV3
  | SerializedBudget;

// ---------------------------------------------------------------------------
// Saved budgets (multi-budget storage)
// ---------------------------------------------------------------------------

export interface SavedBudget {
  id: string;
  name: string;
  createdAt: string;
  lastModifiedAt: string;
  data: SerializedBudgetV4;
  /** Beside `data`, not in it: `data` is also what a share link carries. */
  scenarios?: Scenario[];
}
