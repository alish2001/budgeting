import type { Asset, AssetKind, BudgetLineItem, BudgetPlan } from "@/types/budget";
import { getUnlisted } from "@/lib/assets";
import { createDefaultPlan, hasPlanData, nextItemSortOrder } from "@/lib/budget-plan";
import { getDebtCategoryId } from "@/lib/debt";
import { isSamplePlan } from "@/lib/sample-plan";
import { syncTransactions, type SpendingLog } from "@/lib/spending";

/**
 * What any source of accounts and purchases is turned into before it reaches a
 * plan. A new source (Plaid, a database) only has to produce `ImportedData`.
 */
export interface ImportedData {
  source: string;
  /** Starts the id of every purchase from this source, and no others. */
  transactionPrefix: string;
  /** The currency everything has been converted to. */
  currency: string;
  accounts: ImportedAccount[];
  /** Holdings the source had no price for. */
  unpriced: string[];
  transactions: ImportedTransaction[];
  /** The period the purchases cover in full, inclusive. */
  since: string;
  until: string;
}

export interface ImportedAccount {
  /** The same each time it's imported, so a balance is updated and not added again. */
  id: string;
  label: string;
  side: "own" | "owe";
  kind: AssetKind;
  /** Never negative. Zero when it's empty or closed. */
  value: number;
}

export interface ImportedTransaction {
  id: string;
  date: string;
  label: string;
  /** Positive is money spent, negative is money back. */
  amount: number;
  /** The source's own category, outermost first. */
  category?: string[];
  /** False for pay, transfers and whatever else the source leaves out of totals. */
  isSpending: boolean;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Opening a saved plan gives its debts new ids, so the name counts too. */
function findDebt(plan: BudgetPlan, account: ImportedAccount): BudgetLineItem | undefined {
  return (
    plan.budgetItems.find(({ id }) => id === account.id) ??
    plan.budgetItems.find((item) => item.debt && sameName(item.label, account.label))
  );
}

function findAsset(plan: BudgetPlan, account: ImportedAccount): Asset | undefined {
  const assets = plan.settings.assets ?? [];
  return (
    assets.find(({ id }) => id === account.id) ??
    assets.find(({ label }) => sameName(label, account.label))
  );
}

/** The plan an import adds to. Real accounts don't belong among made-up numbers. */
export function getImportBase(plan: BudgetPlan): BudgetPlan {
  return isSamplePlan(plan) && hasPlanData(plan) ? createDefaultPlan() : plan;
}

/** Already in the plan, on either side: an overdrawn account moves from one to the other. */
export function isInPlan(plan: BudgetPlan, account: ImportedAccount): boolean {
  return Boolean(findAsset(plan, account) ?? findDebt(plan, account)?.debt);
}

export interface ImportChoices {
  accountIds: ReadonlySet<string>;
  withTransactions: boolean;
  /** The accounts are what a net worth typed in earlier was made of. */
  replacesUnlisted: boolean;
}

export function applyImport(
  current: BudgetPlan,
  log: SpendingLog,
  data: ImportedData,
  { accountIds, withTransactions, replacesUnlisted }: ImportChoices,
): { plan: BudgetPlan; log: SpendingLog } {
  let plan = getImportBase(current);
  let added = 0;
  for (const account of data.accounts) {
    if (!accountIds.has(account.id)) continue;
    if (!isInPlan(plan, account)) added += account.side === "own" ? account.value : -account.value;
    plan = setAccount(plan, account);
  }
  if (replacesUnlisted && getUnlisted(plan) > 0) {
    const currentNetWorth = Math.max(0, getUnlisted(plan) - Math.max(0, added));
    plan = { ...plan, settings: { ...plan.settings, currentNetWorth } };
  }
  return { plan, log: withTransactions ? syncTransactions(log, plan, data) : log };
}

function setAccount(plan: BudgetPlan, account: ImportedAccount): BudgetPlan {
  const { id, label, value, kind } = account;
  const isOwned = account.side === "own" && value > 0;
  const isOwed = account.side === "owe" && value > 0;

  const assets = plan.settings.assets ?? [];
  const asset = findAsset(plan, account);
  const nextAssets = asset
    ? assets.flatMap((entry) =>
        // Its name, kind and rate may have been corrected here, so only the value follows.
        entry !== asset ? [entry] : isOwned ? [{ ...entry, id, value }] : [],
      )
    : isOwned
      ? [...assets, { id, label, kind, value }]
      : assets;

  const debt = findDebt(plan, account);
  let budgetItems = plan.budgetItems;
  if (debt) {
    budgetItems = budgetItems.flatMap((item) => {
      if (item !== debt) return [item];
      if (isOwed) {
        return [{ ...item, debt: { annualRate: item.debt?.annualRate ?? 0, balance: value } }];
      }
      // Paid off. A payment is still in the plan until someone takes it out.
      return item.amount > 0 ? [{ ...item, debt: undefined }] : [];
    });
  } else if (isOwed) {
    const categoryId = getDebtCategoryId(plan);
    budgetItems = [
      ...budgetItems,
      {
        id,
        label,
        // Neither is known. Until there's a payment, only the balance counts.
        amount: 0,
        debt: { balance: value, annualRate: 0 },
        categoryId,
        sortOrder: nextItemSortOrder(plan, categoryId),
      },
    ];
  }
  return { ...plan, budgetItems, settings: { ...plan.settings, assets: nextAssets } };
}
