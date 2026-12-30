import type { Asset, AssetKind, BudgetLineItem, BudgetPlan, DebtDetails } from "@/types/budget";
import { getUnlisted } from "@/lib/assets";
import { createDefaultPlan, hasPlanData, nextItemSortOrder } from "@/lib/budget-plan";
import type { DesignLanguage } from "@/lib/design-language";
import { needsRepayment } from "@/lib/debt";
import { applyDraft, type Arrangement, type DraftRow } from "@/lib/plan-draft";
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
  preview?: { count: number; latest: string };
  /** What the accounts that purchases are in are called, by id. */
  accountNames?: Record<string, string>;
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
  /** A credit card, taken to be paid in full every statement until someone says otherwise. */
  isCard?: boolean;
  /** The source's own word for a debt, such as "mortgage" or "loan". */
  owedAs?: string;
}

export interface ImportedTransaction {
  id: string;
  date: string;
  label: string;
  /** Positive is money spent, negative is money back. */
  amount: number;
  /** The source's own category, outermost first. */
  category?: string[];
  /** Excluded is for transfers and whatever else the source leaves out of totals. */
  kind: "spending" | "income" | "excluded";
  /** The id of the account it's in. */
  account?: string;
  /** Shared by lines the source says are one move. */
  link?: string;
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

/** A debt that costs interest nobody has filled in. A card paid in full doesn't. */
export function needsRate(plan: BudgetPlan, account: ImportedAccount): boolean {
  if (account.side !== "owe" || account.value === 0 || account.isCard) return false;
  const debt = findDebt(plan, account)?.debt;
  return !debt || (debt.annualRate === 0 && debt.repayment?.kind !== "statement");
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
  /** Yearly interest by account id, for debts the plan has no rate for. */
  rates?: Readonly<Record<string, number>>;
  /** What to add to the plan, from `draftPlan`. */
  draft?: { rows: DraftRow[]; arrangement: Arrangement; designLanguage?: DesignLanguage };
}

export function applyImport(
  current: BudgetPlan,
  log: SpendingLog,
  data: ImportedData,
  { accountIds, withTransactions, replacesUnlisted, rates = {}, draft }: ImportChoices,
): { plan: BudgetPlan; log: SpendingLog } {
  let plan = getImportBase(current);
  let added = 0;
  for (const account of data.accounts) {
    if (!accountIds.has(account.id)) continue;
    if (!isInPlan(plan, account)) added += account.side === "own" ? account.value : -account.value;
    plan = setAccount(plan, account, rates[account.id]);
  }
  if (replacesUnlisted && getUnlisted(plan) > 0) {
    const currentNetWorth = Math.max(0, getUnlisted(plan) - Math.max(0, added));
    plan = { ...plan, settings: { ...plan.settings, currentNetWorth } };
  }
  let nextLog = log;
  if (draft) {
    ({ plan, log: nextLog } = applyDraft(plan, log, draft.rows, draft.arrangement, draft.designLanguage));
  }
  // Last, so purchases find the items that were just added.
  return { plan, log: withTransactions ? syncTransactions(nextLog, plan, data) : nextLog };
}

function setAccount(plan: BudgetPlan, account: ImportedAccount, rate = 0): BudgetPlan {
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

  const assumed: Pick<DebtDetails, "repayment"> = account.isCard
    ? { repayment: { kind: "statement", isAssumed: true } }
    : {};
  const debt = findDebt(plan, account);
  let budgetItems = plan.budgetItems;
  if (debt) {
    budgetItems = budgetItems.flatMap((item) => {
      if (item !== debt) return [item];
      if (isOwed) {
        // Only the balance follows. Everything else about the debt was filled in here.
        const debt = { ...item.debt, annualRate: item.debt?.annualRate || rate, balance: value };
        const isUndecided = needsRepayment({ amount: item.amount, debt });
        return [{ ...item, debt: isUndecided ? { ...debt, ...assumed } : debt }];
      }
      // Paid off. A payment is still in the plan until someone takes it out.
      return item.amount > 0 ? [{ ...item, debt: undefined }] : [];
    });
  } else if (isOwed) {
    budgetItems = [
      ...budgetItems,
      {
        id,
        label,
        // Neither is known. Until there's a payment, only the balance counts.
        amount: 0,
        debt: { balance: value, annualRate: rate, ...assumed },
        categoryId: null,
        sortOrder: nextItemSortOrder(plan, null),
      },
    ];
  }
  return { ...plan, budgetItems, settings: { ...plan.settings, assets: nextAssets } };
}
