import type {
  CashPart,
  CountedAsset,
  Asset,
  BudgetCategory,
  BudgetLineItem,
  BudgetPlan,
  BudgetPlanSettings,
  DebtDetails,
  FromPay,
  IncomeItem,
  PurchaseScenario,
  SharesHeld,
  Repayment,
  Scenario,
  ScenarioLoan,
  SavedBudget,
  PayDetails,
  SerializedBudgetItem,
  SerializedBudgetV4,
  SerializedCategoryV4,
  StockGrant,
  Vesting,
} from "@/types/budget";
import { isCategoryKind } from "@/types/budget";
import { isAssetKind } from "@/lib/assets";
import { createId, repairCategoryTree } from "@/lib/budget-plan";
import { getBudgetNameOrDefault } from "@/lib/budget-storage";
import { isCategoryIconId } from "@/lib/category-icons";
import { isRegionCode } from "@/lib/canada-tax";
import { syncPay } from "@/lib/pay";
import { USUAL_USD_RATE } from "@/lib/stock";
import { MAX_ANNUAL_RATE } from "@/lib/projection";

// ---------------------------------------------------------------------------
// Normalization of untrusted data: storage, share codes, backup files
// ---------------------------------------------------------------------------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function normalizeIsoDate(dateString: unknown, fallbackIso: string): string {
  if (typeof dateString === "string" && !Number.isNaN(Date.parse(dateString))) {
    return dateString;
  }
  return fallbackIso;
}

export function normalizeAmount(amount: unknown): number | null {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    return null;
  }
  return amount;
}

export function normalizeLabel(label: unknown): string {
  return typeof label === "string" ? label.trim() : "";
}

export function isMonthKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function normalizeLoan(raw: unknown): ScenarioLoan | null {
  if (!isRecord(raw)) return null;
  const downPayment = normalizeAmount(raw.downPayment);
  const annualRate = normalizeAmount(raw.annualRate);
  const months = normalizeAmount(raw.months);
  if (downPayment === null || annualRate === null || months === null || months < 1) return null;
  return { downPayment, annualRate, months: Math.min(Math.round(months), 600) };
}

const SHARES_HELD: readonly SharesHeld[] = ["shares", "options", "units"];

function normalizeCounted(raw: unknown): CountedAsset | null {
  if (!isRecord(raw) || typeof raw.assetId !== "string") return null;
  const value = normalizeAmount(raw.value);
  const { annualRate } = raw;
  if (value === null || typeof annualRate !== "number" || !Number.isFinite(annualRate)) return null;
  return { assetId: raw.assetId, value, annualRate };
}

/** Longer than any vesting schedule. */
const MOST_VESTING_MONTHS = 240;

function normalizeParts(raw: unknown): CashPart[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MOST_VESTING_MONTHS).flatMap((part) =>
    isRecord(part) && typeof part.share === "number" && Number.isFinite(part.share)
      ? [{ after: Math.round(normalizeAmount(part.after) ?? 0), share: part.share }]
      : [],
  );
}

function normalizeVesting(raw: unknown): Vesting | null {
  if (!isRecord(raw)) return null;
  const shares = normalizeAmount(raw.shares);
  const price = normalizeAmount(raw.price);
  if (!shares || price === null) return null;
  const months = Math.min(MOST_VESTING_MONTHS, Math.max(1, Math.round(normalizeAmount(raw.months) ?? 1)));
  const rate = normalizeAmount(raw.rate);
  return {
    shares,
    price,
    ...(raw.currency === "USD" ? { currency: "USD", rate: rate || USUAL_USD_RATE } : { currency: "CAD" }),
    months,
    every: Math.min(months, Math.max(1, Math.round(normalizeAmount(raw.every) ?? 1))),
    cliff: Math.min(months, Math.round(normalizeAmount(raw.cliff) ?? 0)),
  };
}

function normalizeGrant(raw: unknown): StockGrant | null {
  const vesting = normalizeVesting(raw);
  if (!vesting || !isRecord(raw) || !isMonthKey(raw.start)) return null;
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id : createId(),
    name: normalizeLabel(raw.name) || "Company stock",
    start: raw.start,
    ...vesting,
    ...(raw.isPrivate === true ? { isPrivate: true } : {}),
  };
}

function normalizeScenario(raw: unknown): Scenario | null {
  if (!isRecord(raw)) return null;
  if (!isMonthKey(raw.startMonth)) return null;
  const base = {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id : createId(),
    label: normalizeLabel(raw.label) || "Untitled",
    startMonth: raw.startMonth,
    ...(raw.isOff === true ? { isOff: true } : {}),
    ...(typeof raw.tint === "number" && raw.tint >= 0 && raw.tint <= 1
      ? { tint: raw.tint }
      : {}),
  };

  if (raw.kind === "cash") {
    const { amount, repeats } = raw;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount === 0) return null;
    if (repeats !== "once" && repeats !== "monthly") return null;
    const intoRrsp = typeof raw.intoRrsp === "number" && Number.isFinite(raw.intoRrsp) ? raw.intoRrsp : 0;
    const parts = repeats === "once" ? normalizeParts(raw.parts) : [];
    return {
      ...base,
      kind: "cash",
      amount,
      repeats,
      ...(intoRrsp !== 0 && repeats === "monthly" ? { intoRrsp } : {}),
      ...(parts.length > 0 ? { parts } : {}),
    };
  }

  if (raw.kind === "pay" || raw.kind === "shares" || raw.kind === "grant") {
    const pay = normalizePay(raw.pay);
    if (!pay) return null;
    const tied = {
      pay,
      ...(typeof raw.incomeId === "string" && raw.incomeId ? { incomeId: raw.incomeId } : {}),
      ...(raw.isEstimated === true ? { isEstimated: true } : {}),
    };
    if (raw.kind === "pay") {
      const gross = normalizeAmount(raw.gross);
      return gross ? { ...base, kind: "pay", gross, ...tied } : null;
    }
    if (raw.kind === "grant") {
      const vesting = normalizeVesting(raw.vesting);
      return vesting && vesting.price > 0 ? { ...base, kind: "grant", vesting, ...tied } : null;
    }
    const count = normalizeAmount(raw.count);
    const sharePrice = normalizeAmount(raw.price);
    if (!count || !sharePrice) return null;
    const counted = normalizeCounted(raw.counted);
    return {
      ...base,
      kind: "shares",
      holds: SHARES_HELD.find((held) => held === raw.holds) ?? "shares",
      count,
      cost: normalizeAmount(raw.cost) ?? 0,
      price: sharePrice,
      ...tied,
      ...(counted && { counted }),
    };
  }

  if (raw.kind !== "purchase" && raw.kind !== "home") return null;
  const price = normalizeAmount(raw.price);
  if (!price) return null;
  const scenario: PurchaseScenario = { ...base, kind: raw.kind, price };
  const loan = normalizeLoan(raw.loan);
  if (loan) scenario.loan = loan;
  if (typeof raw.yearlyValueChange === "number" && Number.isFinite(raw.yearlyValueChange)) {
    scenario.yearlyValueChange = Math.max(-100, raw.yearlyValueChange);
  }
  const monthlyCosts = normalizeAmount(raw.monthlyCosts);
  if (monthlyCosts) scenario.monthlyCosts = monthlyCosts;
  const monthlySavings = normalizeAmount(raw.monthlySavings);
  if (monthlySavings) scenario.monthlySavings = monthlySavings;
  if (isRecord(raw.savingUp) && isRecord(raw.savingUp.otherwise) && !loan) {
    const share = normalizeAmount(raw.savingUp.share);
    const { startMonth } = raw.savingUp.otherwise;
    const otherLoan = normalizeLoan(raw.savingUp.otherwise.loan);
    if (share && share <= 100 && isMonthKey(startMonth)) {
      scenario.savingUp = { share, otherwise: { startMonth, ...(otherLoan && { loan: otherLoan }) } };
    }
  }
  return scenario;
}

/** Undefined when there are none, so plans without any stay as they were. */
export function normalizeScenarios(value: unknown): Scenario[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const scenarios = value
    .map(normalizeScenario)
    .filter((scenario): scenario is Scenario => scenario !== null);
  return scenarios.length > 0 ? scenarios : undefined;
}

export function normalizePay(value: unknown): PayDetails | null {
  if (!isRecord(value) || value.country !== "CA" || !isRegionCode(value.region)) return null;
  const gross = normalizeAmount(value.gross);
  if (gross === null) return null;
  const percent = (raw: unknown) => Math.min(100, normalizeAmount(raw) ?? 0);
  const grants = Array.isArray(value.grants)
    ? value.grants.map(normalizeGrant).filter((grant): grant is StockGrant => grant !== null)
    : [];
  return {
    country: "CA",
    region: value.region,
    gross,
    ownRrspPercent: percent(value.ownRrspPercent),
    employerRrspPercent: percent(value.employerRrspPercent),
    ...(grants.length > 0 ? { grants } : {}),
  };
}

export function normalizeDebt(value: unknown): DebtDetails | null {
  if (!isRecord(value)) return null;
  const balance = normalizeAmount(value.balance);
  if (balance === null) return null;
  const repayment = normalizeRepayment(value.repayment);
  return {
    balance,
    annualRate: Math.min(100, normalizeAmount(value.annualRate) ?? 0),
    ...(repayment ? { repayment } : {}),
  };
}

/** Undefined for a payment made every month, or anything that can't be read. */
function normalizeRepayment(value: unknown): Repayment | undefined {
  if (!isRecord(value)) return undefined;
  switch (value.kind) {
    case "statement":
      return { kind: "statement", ...(value.isAssumed === true && { isAssumed: true }) };
    case "interest":
      return { kind: "interest", ...normalizeExtra(value.extra, value.everyMonths) };
    case "once":
      return isMonthKey(value.month) ? { kind: "once", month: value.month } : undefined;
  }
}

export function normalizeExtra(extra: unknown, everyMonths: unknown) {
  return {
    extra: normalizeAmount(extra) ?? 0,
    everyMonths: Math.min(120, Math.max(1, Math.round(normalizeAmount(everyMonths) ?? 1))),
  };
}

export function normalizeAsset(raw: unknown): Asset | null {
  if (!isRecord(raw)) return null;
  const label = normalizeLabel(raw.label);
  const value = normalizeAmount(raw.value);
  if (!label || value === null) return null;
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id : createId(),
    label,
    kind: isAssetKind(raw.kind) ? raw.kind : "other",
    value,
    ...(typeof raw.annualRate === "number" && Number.isFinite(raw.annualRate)
      ? { annualRate: Math.min(Math.max(raw.annualRate, -100), MAX_ANNUAL_RATE) }
      : {}),
  };
}

function isPayPart(value: unknown): value is FromPay["part"] {
  return value === "own" || value === "employer";
}

export function normalizePlan(value: unknown): BudgetPlan | null {
  if (!isRecord(value)) return null;
  if (!Array.isArray(value.categories) || !Array.isArray(value.budgetItems)) {
    return null;
  }

  const now = new Date().toISOString();
  const knownCategoryIds = new Set<string>();

  const categories: BudgetCategory[] = value.categories
    .map((raw, index): BudgetCategory | null => {
      if (!isRecord(raw)) return null;
      const id =
        typeof raw.id === "string" && raw.id.trim() ? raw.id : createId();
      const name = normalizeLabel(raw.name) || "Category";
      const targetPercentage =
        typeof raw.targetPercentage === "number" &&
        Number.isFinite(raw.targetPercentage)
          ? raw.targetPercentage
          : 0;
      const colorToken =
        typeof raw.colorToken === "string" && raw.colorToken.trim()
          ? raw.colorToken
          : "#64748b";
      const sortOrder =
        typeof raw.sortOrder === "number" && Number.isFinite(raw.sortOrder)
          ? raw.sortOrder
          : index;
      knownCategoryIds.add(id);
      return {
        id,
        name,
        targetPercentage,
        colorToken,
        sortOrder,
        parentCategoryId:
          typeof raw.parentCategoryId === "string" ? raw.parentCategoryId : null,
        ...(isCategoryKind(raw.kind) ? { kind: raw.kind } : {}),
        ...(isCategoryIconId(raw.icon) ? { icon: raw.icon } : {}),
        isDefault: raw.isDefault === true,
        createdAt: normalizeIsoDate(raw.createdAt, now),
        updatedAt: normalizeIsoDate(raw.updatedAt, now),
      };
    })
    .filter((category): category is BudgetCategory => category !== null);

  const budgetItems: BudgetLineItem[] = value.budgetItems
    .map((raw, index): BudgetLineItem | null => {
      if (!isRecord(raw)) return null;
      const label = normalizeLabel(raw.label);
      const amount = normalizeAmount(raw.amount);
      if (!label || amount === null) return null;
      const categoryId =
        typeof raw.categoryId === "string" && knownCategoryIds.has(raw.categoryId)
          ? raw.categoryId
          : null;
      const debt = normalizeDebt(raw.debt);
      // Older plans filed debts under a category even when nothing was paid
      const isUncounted = debt !== null && amount === 0;
      const fromPay =
        isRecord(raw.fromPay) &&
        typeof raw.fromPay.incomeId === "string" &&
        isPayPart(raw.fromPay.part)
          ? { incomeId: raw.fromPay.incomeId, part: raw.fromPay.part }
          : null;
      return {
        id: typeof raw.id === "string" && raw.id.trim() ? raw.id : createId(),
        label,
        amount,
        categoryId: isUncounted ? null : categoryId,
        sortOrder:
          typeof raw.sortOrder === "number" && Number.isFinite(raw.sortOrder)
            ? raw.sortOrder
            : index,
        ...(debt ? { debt } : {}),
        ...(fromPay ? { fromPay } : {}),
      };
    })
    .filter((item): item is BudgetLineItem => item !== null);

  const incomeItems: IncomeItem[] = Array.isArray(value.incomeItems)
    ? value.incomeItems
        .map((raw, index): IncomeItem | null => {
          if (!isRecord(raw)) return null;
          const label = normalizeLabel(raw.label);
          const amount = normalizeAmount(raw.amount);
          if (!label || amount === null) return null;
          const pay = normalizePay(raw.pay);
          return {
            id: typeof raw.id === "string" && raw.id.trim() ? raw.id : createId(),
            label,
            amount,
            sortOrder:
              typeof raw.sortOrder === "number" && Number.isFinite(raw.sortOrder)
                ? raw.sortOrder
                : index,
            ...(pay ? { pay } : {}),
          };
        })
        .filter((item): item is IncomeItem => item !== null)
    : [];

  const rawSettings = isRecord(value.settings) ? value.settings : {};
  const settings: BudgetPlanSettings = {
    unassignedBehavior:
      rawSettings.unassignedBehavior === "delete" ? "delete" : "keep",
  };
  if (Number.isFinite(rawSettings.currentNetWorth)) {
    settings.currentNetWorth = rawSettings.currentNetWorth as number;
  }
  if (Array.isArray(rawSettings.assets)) {
    const assets = rawSettings.assets
      .map(normalizeAsset)
      .filter((asset): asset is Asset => asset !== null);
    if (assets.length > 0) settings.assets = assets;
  }
  if (Number.isFinite(rawSettings.annualReturn)) {
    settings.annualReturn = rawSettings.annualReturn as number;
  }
  if (Number.isFinite(rawSettings.annualInflation)) {
    settings.annualInflation = Math.min(
      Math.max(rawSettings.annualInflation as number, 0),
      MAX_ANNUAL_RATE,
    );
  }
  if (typeof rawSettings.keepUnplanned === "boolean") {
    settings.keepUnplanned = rawSettings.keepUnplanned;
  }
  if (typeof rawSettings.showTargets === "boolean") {
    settings.showTargets = rawSettings.showTargets;
  }

  const name =
    typeof value.name === "string" && value.name.trim()
      ? value.name.trim()
      : undefined;
  const scenarios = normalizeScenarios(value.scenarios);

  // Salaries are worked out again, so a plan picks up a new year's tax rates.
  return syncPay({
    id: typeof value.id === "string" && value.id.trim() ? value.id : createId(),
    name,
    schemaVersion: 3,
    incomeItems,
    categories: repairCategoryTree(categories),
    budgetItems,
    settings,
    ...(scenarios ? { scenarios } : {}),
    selectedCategoryId: null,
    createdAt: normalizeIsoDate(value.createdAt, now),
    updatedAt: normalizeIsoDate(value.updatedAt, now),
  });
}

// Defensive bound on `children` recursion when reading untrusted payloads.
const MAX_SERIALIZED_CATEGORY_DEPTH = 32;

/** Accepts v3 or v4 saved-budget payloads, always returning v4. */
export function normalizeSerializedBudget(value: unknown): SerializedBudgetV4 | null {
  if (!isRecord(value) || (value.version !== 3 && value.version !== 4)) {
    return null;
  }
  if (!Array.isArray(value.income) || !Array.isArray(value.categories)) {
    return null;
  }

  const cleanItems = (raw: unknown) =>
    Array.isArray(raw)
      ? raw
          .map((item) => {
            if (!isRecord(item)) return null;
            const label = normalizeLabel(item.label);
            const amount = normalizeAmount(item.amount);
            if (!label || amount === null) return null;
            const clean: SerializedBudgetItem = { label, amount };
            const pay = normalizePay(item.pay);
            const debt = normalizeDebt(item.debt);
            if (pay) clean.pay = pay;
            if (debt) clean.debt = debt;
            if (
              isRecord(item.fromPay) &&
              typeof item.fromPay.income === "number" &&
              isPayPart(item.fromPay.part)
            ) {
              clean.fromPay = { income: item.fromPay.income, part: item.fromPay.part };
            }
            return clean;
          })
          .filter((item): item is SerializedBudgetItem => item !== null)
      : [];

  const cleanCategories = (raw: unknown, depth: number): SerializedCategoryV4[] =>
    Array.isArray(raw) && depth < MAX_SERIALIZED_CATEGORY_DEPTH
      ? raw
          .map((entry): SerializedCategoryV4 | null => {
            if (!isRecord(entry)) return null;
            const category: SerializedCategoryV4 = {
              name: normalizeLabel(entry.name) || "Category",
              targetPercentage:
                typeof entry.targetPercentage === "number" &&
                Number.isFinite(entry.targetPercentage)
                  ? entry.targetPercentage
                  : 0,
              items: cleanItems(entry.items),
            };
            if (isCategoryKind(entry.kind)) category.kind = entry.kind;
            if (isCategoryIconId(entry.icon)) category.icon = entry.icon;
            if (typeof entry.color === "string" && /^#[0-9a-f]{6}$/i.test(entry.color)) {
              category.color = entry.color;
            }
            const children = cleanCategories(entry.children, depth + 1);
            if (children.length > 0) category.children = children;
            return category;
          })
          .filter((category): category is SerializedCategoryV4 => category !== null)
      : [];

  return {
    version: 4,
    name:
      typeof value.name === "string" && value.name.trim()
        ? value.name.trim()
        : undefined,
    income: cleanItems(value.income),
    categories: cleanCategories(value.categories, 0),
    unassigned: value.unassigned ? cleanItems(value.unassigned) : undefined,
  };
}

export function normalizeSavedBudget(value: unknown): SavedBudget | null {
  if (!isRecord(value)) return null;

  const data = normalizeSerializedBudget(value.data);
  if (!data) return null;
  const scenarios = normalizeScenarios(value.scenarios);

  const nowIso = new Date().toISOString();

  return {
    id: typeof value.id === "string" && value.id.trim() ? value.id : createId(),
    name: getBudgetNameOrDefault(
      typeof value.name === "string" ? value.name : undefined,
      undefined,
    ),
    createdAt: normalizeIsoDate(value.createdAt, nowIso),
    lastModifiedAt: normalizeIsoDate(value.lastModifiedAt, nowIso),
    data,
    ...(scenarios ? { scenarios } : {}),
  };
}
