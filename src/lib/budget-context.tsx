"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  AnySerializedBudget,
  BudgetCategory,
  BudgetLineItem,
  BudgetPlan,
  BudgetPlanSettings,
  CategoryKind,
  Asset,
  DebtDetails,
  IncomeItem,
  PayDetails,
  SavedBudget,
  Scenario,
  SerializedBudgetV4,
  SpecialSelectionId,
} from "@/types/budget";
import {
  createCategory,
  createDefaultPlan,
  createId,
  getEffectiveTarget,
  getSubtreeCategoryIds,
  getSubtreeItemTotal,
  getTotalBudgeted,
  getTotalForCategory,
  getTotalIncome as selectTotalIncome,
  hasPlanData,
  isBalanceOnly,
  nextIncomeSortOrder,
  nextItemSortOrder,
  planFromSerialized,
  planFromSerializedV3,
  serializedV3ToV4,
  promoteChildrenOf,
  reindexSiblingGroups,
  serializePlan,
  serializedV2ToV3,
  wouldCreateCycle,
} from "@/lib/budget-plan";
import { CURRENT_PLAN_STORAGE_KEY, generateBudgetName, getBudgetNameOrDefault } from "@/lib/budget-storage";
import {
  isRecord,
  normalizeAmount,
  normalizeIsoDate,
  normalizeLabel,
  normalizePlan,
  normalizeSavedBudget,
} from "@/lib/budget-normalize";
import { HAS_BACKEND } from "@/lib/has-backend";
import { SYNCED_KEY, usesAccountStorage, isDeviceForgotten } from "@/lib/device";
import { isUntouchedSample, SAMPLE_PLAN } from "@/lib/sample-plan";
import { syncPay, withSavingsCategory } from "@/lib/pay";
import {
  EMPTY_SPENDING,
  mergeSpending,
  normalizeSpending,
  SPENDING_STORAGE_KEY,
  type SpendingLog,
} from "@/lib/spending";
import { applyDelta, takeBack, type PurchaseDelta } from "@/lib/purchase-delta";
import { formatMoney } from "@/lib/utils";

// v3 storage keys
export const SAVED_PLANS_STORAGE_KEY = "oversight-saved-plans-v3";
export const APP_STATE_META_STORAGE_KEY = "oversight-app-meta-v3";

// Legacy v2 keys (read once, then migrated forward)
const LEGACY_CURRENT_BUDGET_KEY = "oversight-current-budget-v2";
const LEGACY_SAVED_BUDGETS_KEY = "oversight-saved-budgets-v2";

const APP_STATE_VERSION = 3;
const PERSIST_DEBOUNCE_MS = 200;

// ---------------------------------------------------------------------------
// Hydration helper
// ---------------------------------------------------------------------------

const emptySubscribe = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

interface PersistedCurrentPlanV3 {
  version: number;
  currentPlan: BudgetPlan;
}

interface PersistedSavedPlansV3 {
  version: number;
  savedBudgets: SavedBudget[];
}

interface PersistedMetaV3 {
  version: number;
  revision: number;
  updatedAt: string;
}

export interface BudgetStoreState {
  currentPlan: BudgetPlan;
  savedBudgets: SavedBudget[];
  revision: number;
  /** What was actually spent. Stored apart from the plan, so sharing can't include it. */
  spending?: SpendingLog;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** What a category looks like. An undefined icon goes back to following the name. */
export type CategoryLook = Partial<Pick<BudgetCategory, "icon" | "colorToken">>;

type BudgetAction =
  | { type: "HYDRATE"; storeState: BudgetStoreState; message?: string; extend?: boolean }
  | { type: "ADD_INCOME_ITEM"; item: IncomeItem }
  | { type: "UPDATE_INCOME_ITEM"; id: string; label: string; amount: number; coalesceKey?: string }
  | { type: "REMOVE_INCOME_ITEM"; id: string }
  /** Adds the salary, or replaces the income item with the same id. */
  | { type: "SET_SALARY"; id: string; label: string; pay: PayDetails }
  /** Adds the payment with its debt, or updates the item with the same id. */
  | { type: "SET_DEBT"; item: BudgetLineItem & { debt: DebtDetails } }
  | { type: "REMOVE_DEBT"; id: string }
  /**
   * Adds the asset, or replaces the one with the same id. `isUnlisted` means
   * the net worth typed in earlier already counts it.
   */
  | { type: "SET_ASSET"; asset: Asset; isUnlisted?: boolean }
  | { type: "REMOVE_ASSET"; id: string }
  | { type: "ADD_CATEGORY"; category: BudgetCategory }
  | { type: "RENAME_CATEGORY"; categoryId: string; name: string }
  | { type: "UPDATE_CATEGORY_TARGET"; categoryId: string; targetPercentage: number }
  | { type: "SET_CATEGORY_TARGETS"; targets: Record<string, number>; coalesceKey?: string }
  | { type: "SET_CATEGORY_KIND"; categoryId: string; kind: CategoryKind }
  | { type: "UPDATE_CATEGORY_LOOK"; categoryId: string; look: CategoryLook }
  | { type: "UPDATE_SETTINGS"; settings: Partial<BudgetPlanSettings>; coalesceKey?: string }
  | {
      type: "DELETE_CATEGORY";
      categoryId: string;
      behavior: "keep" | "delete";
      childBehavior: "promote" | "delete-subtree";
    }
  | {
      type: "MOVE_CATEGORY";
      categoryId: string;
      newParentId: string | null;
      index?: number;
    }
  | {
      type: "REORDER_CATEGORIES";
      parentId: string | null;
      orderedCategoryIds: string[];
    }
  | { type: "ADD_BUDGET_ITEM"; item: BudgetLineItem }
  | { type: "UPDATE_BUDGET_ITEM"; id: string; label: string; amount: number; coalesceKey?: string }
  | { type: "REMOVE_BUDGET_ITEM"; id: string }
  | { type: "MOVE_BUDGET_ITEM"; id: string; categoryId: string | null; index?: number }
  | { type: "SAVE_SCENARIO"; scenario: Scenario; coalesceKey?: string }
  | { type: "REMOVE_SCENARIO"; id: string }
  | { type: "SET_SELECTED_CATEGORY"; categoryId: string | SpecialSelectionId | null }
  | { type: "CLEAR_ALL" }
  | { type: "IMPORT_PLAN"; plan: BudgetPlan; message?: string }
  | { type: "RESTORE_BACKUP"; plan: BudgetPlan; savedBudgets: SavedBudget[]; spending?: SpendingLog }
  | { type: "SET_CURRENT_BUDGET_NAME"; name: string | undefined; automatic?: boolean }
  | { type: "SAVE_CURRENT_BUDGET"; budget: SavedBudget; budgetName: string }
  | { type: "LOAD_SAVED_BUDGET"; budgetId: string }
  | { type: "RENAME_SAVED_BUDGET"; budget: SavedBudget }
  | { type: "DELETE_SAVED_BUDGET"; budgetId: string };

interface UpdateSpendingAction {
  type: "UPDATE_SPENDING";
  spending: SpendingLog;
  /** When accounts come in with the purchases, so both undo as one step. */
  plan?: BudgetPlan;
  label: string;
  announce: boolean;
}

/** Purchases that the account changed by itself, many at once. */
interface AccountChangeAction {
  type: "ACCOUNT_CHANGE";
  /** What the account calls it, to take it back later. */
  id: string;
  label: string;
  /** What the account had before it, as far as the page knows. */
  from: SpendingLog;
  delta: PurchaseDelta;
}

/** The account has taken `owed` back, or done it again. This is how things stand now. */
interface SettleAction {
  type: "SETTLE";
  owed: Owed;
  /** Null when it couldn't be done at all, so what the page showed already has to go back. */
  delta: PurchaseDelta | null;
  message?: string;
}

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

function createInitialStoreState(): BudgetStoreState {
  return {
    currentPlan: createDefaultPlan(),
    savedBudgets: [],
    revision: 0,
  };
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Legacy v2 migration
// ---------------------------------------------------------------------------

function migrateLegacyCurrentBudget(raw: string | null): BudgetPlan | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !isRecord(parsed.currentBudget)) return null;
    const budget = parsed.currentBudget as Record<string, unknown>;
    const categories = isRecord(budget.categories) ? budget.categories : {};

    const pickItems = (key: string) => {
      const cat = (categories as Record<string, unknown>)[key];
      const items = isRecord(cat) && Array.isArray(cat.items) ? cat.items : [];
      return items
        .map((item) => {
          if (!isRecord(item)) return null;
          const label = normalizeLabel(item.label);
          const amount = normalizeAmount(item.amount);
          if (!label || amount === null) return null;
          return { label, amount };
        })
        .filter((item): item is { label: string; amount: number } => item !== null);
    };

    const targets = isRecord(budget.targetPercentages)
      ? budget.targetPercentages
      : {};
    const targetFor = (key: string, fallback: number) =>
      typeof (targets as Record<string, unknown>)[key] === "number"
        ? ((targets as Record<string, number>)[key] as number)
        : fallback;

    const serialized = serializedV2ToV3({
      items: {
        needs: pickItems("needs"),
        wants: pickItems("wants"),
        savings: pickItems("savings"),
        income: pickItems("income"),
      },
      targets: {
        needs: targetFor("needs", 50),
        wants: targetFor("wants", 30),
        savings: targetFor("savings", 20),
      },
    });

    const plan = planFromSerializedV3(serialized);
    const name =
      typeof budget.currentBudgetName === "string" && budget.currentBudgetName.trim()
        ? budget.currentBudgetName.trim()
        : undefined;
    plan.name = name;
    return plan;
  } catch {
    return null;
  }
}

function migrateLegacySavedBudgets(raw: string | null): SavedBudget[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed.savedBudgets)) return [];

    return parsed.savedBudgets
      .map((value): SavedBudget | null => {
        if (!isRecord(value) || !isRecord(value.data)) return null;
        const legacyData = value.data as Record<string, unknown>;
        if (!isRecord(legacyData.items)) return null;
        const items = legacyData.items as Record<string, unknown>;

        const pick = (key: string) =>
          Array.isArray(items[key])
            ? (items[key] as unknown[])
                .map((item) => {
                  if (!isRecord(item)) return null;
                  const label = normalizeLabel(item.label);
                  const amount = normalizeAmount(item.amount);
                  if (!label || amount === null) return null;
                  return { label, amount };
                })
                .filter((item): item is { label: string; amount: number } => item !== null)
            : [];

        const legacyTargets = isRecord(legacyData.targets)
          ? (legacyData.targets as Record<string, unknown>)
          : null;
        const targetFor = (key: string, fallback: number) =>
          legacyTargets && typeof legacyTargets[key] === "number"
            ? (legacyTargets[key] as number)
            : fallback;

        const data = serializedV3ToV4(
          serializedV2ToV3({
            items: {
              needs: pick("needs"),
              wants: pick("wants"),
              savings: pick("savings"),
              income: pick("income"),
            },
            targets: legacyTargets
              ? {
                  needs: targetFor("needs", 50),
                  wants: targetFor("wants", 30),
                  savings: targetFor("savings", 20),
                }
              : undefined,
          }),
        );

        const nowIso = new Date().toISOString();
        return {
          id: typeof value.id === "string" && value.id.trim() ? value.id : createId(),
          name: getBudgetNameOrDefault(
            typeof value.name === "string" ? value.name : undefined,
          ),
          createdAt: normalizeIsoDate(value.createdAt, nowIso),
          lastModifiedAt: normalizeIsoDate(value.lastModifiedAt, nowIso),
          data,
        };
      })
      .filter((budget): budget is SavedBudget => budget !== null);
  } catch {
    return [];
  }
}

function parsePersistedCurrentPlan(raw: string | null): BudgetPlan | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== APP_STATE_VERSION) return null;
    return normalizePlan(parsed.currentPlan);
  } catch {
    return null;
  }
}

function parsePersistedSavedPlans(raw: string | null): SavedBudget[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== APP_STATE_VERSION) return null;
    if (!Array.isArray(parsed.savedBudgets)) return [];
    return parsed.savedBudgets
      .map(normalizeSavedBudget)
      .filter((budget): budget is SavedBudget => budget !== null);
  } catch {
    return null;
  }
}

function parsePersistedMeta(raw: string | null): PersistedMetaV3 | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== APP_STATE_VERSION) return null;

    const revision =
      typeof parsed.revision === "number" &&
      Number.isInteger(parsed.revision) &&
      parsed.revision >= 0
        ? parsed.revision
        : null;
    if (revision === null) return null;

    const updatedAt =
      typeof parsed.updatedAt === "string" &&
      !Number.isNaN(Date.parse(parsed.updatedAt))
        ? parsed.updatedAt
        : new Date().toISOString();

    return { version: APP_STATE_VERSION, revision, updatedAt };
  } catch {
    return null;
  }
}

const financialKeys = [CURRENT_PLAN_STORAGE_KEY, SAVED_PLANS_STORAGE_KEY, SPENDING_STORAGE_KEY,
  LEGACY_CURRENT_BUDGET_KEY, LEGACY_SAVED_BUDGETS_KEY, APP_STATE_META_STORAGE_KEY, SYNCED_KEY, "oversight-lens-v1"];

export function clearLegacyBudget() {
  if (isDeviceForgotten()) return;
  for (const key of financialKeys) localStorage.removeItem(key);
}

const inAccount = () => HAS_BACKEND && usesAccountStorage();

function loadStoreFromStorage(): BudgetStoreState {
  // 1. Prefer v3 data.
  let currentPlan = parsePersistedCurrentPlan(
    window.localStorage.getItem(CURRENT_PLAN_STORAGE_KEY),
  );
  let savedBudgets = parsePersistedSavedPlans(
    window.localStorage.getItem(SAVED_PLANS_STORAGE_KEY),
  );

  // 2. Fall back to migrating legacy v2 data.
  if (!currentPlan) {
    currentPlan =
      migrateLegacyCurrentBudget(
        window.localStorage.getItem(LEGACY_CURRENT_BUDGET_KEY),
      ) || createDefaultPlan();
  }
  if (savedBudgets === null) {
    savedBudgets = migrateLegacySavedBudgets(
      window.localStorage.getItem(LEGACY_SAVED_BUDGETS_KEY),
    );
  }

  const meta = parsePersistedMeta(
    window.localStorage.getItem(APP_STATE_META_STORAGE_KEY),
  );

  if (hasPlanData(currentPlan) && !currentPlan.name) {
    currentPlan.name = generateBudgetName();
  }

  return {
    currentPlan,
    savedBudgets,
    revision: meta?.revision ?? 0,
    spending: loadSpending(),
  };
}

function loadSpending(): SpendingLog {
  try {
    return normalizeSpending(JSON.parse(window.localStorage.getItem(SPENDING_STORAGE_KEY) ?? "null"));
  } catch {
    return EMPTY_SPENDING;
  }
}

function toPersistedCurrentPlan(currentPlan: BudgetPlan): PersistedCurrentPlanV3 {
  return { version: APP_STATE_VERSION, currentPlan };
}

function toPersistedSavedPlans(savedBudgets: SavedBudget[]): PersistedSavedPlansV3 {
  return { version: APP_STATE_VERSION, savedBudgets };
}

function toPersistedMeta(revision: number): PersistedMetaV3 {
  return {
    version: APP_STATE_VERSION,
    revision,
    updatedAt: new Date().toISOString(),
  };
}

/** Lightweight check used by route guards without spinning up the provider. */
export function readStoredPlanHasData(): boolean {
  try {
    const v3 = parsePersistedCurrentPlan(
      window.localStorage.getItem(CURRENT_PLAN_STORAGE_KEY),
    );
    if (v3) return hasPlanData(v3);

    const legacy = migrateLegacyCurrentBudget(
      window.localStorage.getItem(LEGACY_CURRENT_BUDGET_KEY),
    );
    return legacy ? hasPlanData(legacy) : false;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Reducer helpers
// ---------------------------------------------------------------------------

function withPlan(
  state: BudgetStoreState,
  updater: (plan: BudgetPlan) => BudgetPlan,
): BudgetStoreState {
  const updated = syncPay(updater(state.currentPlan));
  if (updated === state.currentPlan) return state;
  return {
    ...state,
    currentPlan: { ...updated, updatedAt: new Date().toISOString() },
    revision: state.revision + 1,
  };
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

function budgetReducer(state: BudgetStoreState, action: BudgetAction): BudgetStoreState {
  switch (action.type) {
    case "HYDRATE":
      return action.storeState;

    case "ADD_INCOME_ITEM":
      return withPlan(state, (plan) => ({
        ...plan,
        incomeItems: [...plan.incomeItems, action.item],
      }));

    case "UPDATE_INCOME_ITEM":
      return withPlan(state, (plan) => ({
        ...plan,
        incomeItems: plan.incomeItems.map((item) =>
          item.id === action.id
            ? { ...item, label: action.label, amount: action.amount }
            : item,
        ),
      }));

    case "REMOVE_INCOME_ITEM":
      return withPlan(state, (plan) => ({
        ...plan,
        incomeItems: plan.incomeItems.filter((item) => item.id !== action.id),
      }));

    case "SET_SALARY":
      return withPlan(state, (plan) => {
        const existing = plan.incomeItems.find((item) => item.id === action.id);
        const salary: IncomeItem = {
          id: action.id,
          label: action.label,
          amount: 0, // filled in by syncPay
          sortOrder: existing?.sortOrder ?? nextIncomeSortOrder(plan),
          pay: action.pay,
        };
        const incomeItems = existing
          ? plan.incomeItems.map((item) => (item.id === action.id ? salary : item))
          : [...plan.incomeItems, salary];
        const updated = { ...plan, incomeItems };
        return action.pay.ownRrspPercent + action.pay.employerRrspPercent > 0
          ? withSavingsCategory(updated)
          : updated;
      });

    case "SET_DEBT":
      return withPlan(state, (plan) => ({
        ...plan,
        budgetItems: plan.budgetItems.some((item) => item.id === action.item.id)
          ? plan.budgetItems.map((item) => (item.id === action.item.id ? action.item : item))
          : [...plan.budgetItems, action.item],
      }));

    case "REMOVE_DEBT":
      return withPlan(state, (plan) => ({
        ...plan,
        budgetItems: plan.budgetItems
          // Without a payment there's nothing left to keep
          .filter((item) => item.id !== action.id || !isBalanceOnly(item))
          .map((item) => (item.id === action.id ? { ...item, debt: undefined } : item)),
      }));

    case "SET_ASSET":
      return withPlan(state, (plan) => {
        const { assets = [], currentNetWorth = 0 } = plan.settings;
        const isNew = !assets.some((asset) => asset.id === action.asset.id);
        return {
          ...plan,
          settings: {
            ...plan.settings,
            assets: isNew
              ? [...assets, action.asset]
              : assets.map((asset) => (asset.id === action.asset.id ? action.asset : asset)),
            ...(isNew && action.isUnlisted
              ? { currentNetWorth: Math.max(0, currentNetWorth - action.asset.value) }
              : {}),
          },
        };
      });

    case "REMOVE_ASSET":
      return withPlan(state, (plan) => ({
        ...plan,
        settings: {
          ...plan.settings,
          assets: plan.settings.assets?.filter((asset) => asset.id !== action.id),
        },
      }));

    case "ADD_CATEGORY":
      return withPlan(state, (plan) => ({
        ...plan,
        categories: [...plan.categories, action.category],
      }));

    case "RENAME_CATEGORY":
      return withPlan(state, (plan) => ({
        ...plan,
        categories: plan.categories.map((category) =>
          category.id === action.categoryId
            ? { ...category, name: action.name, updatedAt: new Date().toISOString() }
            : category,
        ),
      }));

    case "UPDATE_CATEGORY_TARGET":
      return withPlan(state, (plan) => ({
        ...plan,
        settings: { ...plan.settings, showTargets: true },
        categories: plan.categories.map((category) =>
          category.id === action.categoryId
            ? { ...category, targetPercentage: action.targetPercentage }
            : category,
        ),
      }));

    case "SET_CATEGORY_TARGETS":
      return withPlan(state, (plan) => ({
        ...plan,
        settings: { ...plan.settings, showTargets: true },
        categories: plan.categories.map((category) =>
          action.targets[category.id] !== undefined
            ? { ...category, targetPercentage: action.targets[category.id] }
            : category,
        ),
      }));

    case "SET_CATEGORY_KIND":
      return withPlan(state, (plan) => ({
        ...plan,
        categories: plan.categories.map((category) =>
          category.id === action.categoryId
            ? { ...category, kind: action.kind }
            : category,
        ),
      }));

    case "UPDATE_CATEGORY_LOOK":
      return withPlan(state, (plan) => ({
        ...plan,
        categories: plan.categories.map((category) =>
          category.id === action.categoryId ? { ...category, ...action.look } : category,
        ),
      }));

    case "UPDATE_SETTINGS":
      return withPlan(state, (plan) => ({
        ...plan,
        settings: { ...plan.settings, ...action.settings },
      }));

    case "DELETE_CATEGORY":
      return withPlan(state, (plan) => {
        // "promote" removes only this category (children re-attach to its
        // parent and keep their items); "delete-subtree" removes the whole
        // subtree, applying the item behavior to every item in it.
        const removedIds = new Set(
          action.childBehavior === "delete-subtree"
            ? getSubtreeCategoryIds(plan.categories, action.categoryId)
            : [action.categoryId],
        );
        const categoriesAfterPromote =
          action.childBehavior === "promote"
            ? promoteChildrenOf(plan.categories, action.categoryId)
            : plan.categories;
        const remainingCategories = reindexSiblingGroups(
          categoriesAfterPromote.filter((category) => !removedIds.has(category.id)),
        );
        const budgetItems =
          action.behavior === "delete"
            ? plan.budgetItems.filter(
                (item) => item.categoryId === null || !removedIds.has(item.categoryId),
              )
            : plan.budgetItems.map((item) =>
                item.categoryId !== null && removedIds.has(item.categoryId)
                  ? { ...item, categoryId: null }
                  : item,
              );
        return { ...plan, categories: remainingCategories, budgetItems };
      });

    case "MOVE_CATEGORY":
      return withPlan(state, (plan) => {
        const moving = plan.categories.find(
          (category) => category.id === action.categoryId,
        );
        if (!moving) return plan;
        if ((moving.parentCategoryId ?? null) === action.newParentId) return plan;
        if (wouldCreateCycle(plan.categories, action.categoryId, action.newParentId)) {
          return plan;
        }

        const targetSiblings = plan.categories
          .filter(
            (category) =>
              (category.parentCategoryId ?? null) === action.newParentId &&
              category.id !== action.categoryId,
          )
          .sort((a, b) => a.sortOrder - b.sortOrder);
        const insertIndex =
          action.index === undefined
            ? targetSiblings.length
            : Math.max(0, Math.min(action.index, targetSiblings.length));

        return {
          ...plan,
          categories: reindexSiblingGroups(
            plan.categories.map((category) =>
              category.id === action.categoryId
                ? {
                    ...category,
                    parentCategoryId: action.newParentId,
                    // Fractional order slots between the new siblings; the
                    // reindex pass renumbers the group densely.
                    sortOrder:
                      insertIndex === 0
                        ? (targetSiblings[0]?.sortOrder ?? 0) - 1
                        : targetSiblings[insertIndex - 1].sortOrder + 0.5,
                    updatedAt: new Date().toISOString(),
                  }
                : category,
            ),
          ),
        };
      });

    case "REORDER_CATEGORIES":
      return withPlan(state, (plan) => {
        const orderMap = new Map(
          action.orderedCategoryIds.map((id, index) => [id, index]),
        );
        return {
          ...plan,
          categories: plan.categories.map((category) =>
            (category.parentCategoryId ?? null) === action.parentId &&
            orderMap.has(category.id)
              ? { ...category, sortOrder: orderMap.get(category.id) as number }
              : category,
          ),
        };
      });

    case "ADD_BUDGET_ITEM":
      return withPlan(state, (plan) => ({
        ...plan,
        budgetItems: [...plan.budgetItems, action.item],
      }));

    case "UPDATE_BUDGET_ITEM":
      return withPlan(state, (plan) => ({
        ...plan,
        budgetItems: plan.budgetItems.map((item) =>
          item.id === action.id
            ? { ...item, label: action.label, amount: action.amount }
            : item,
        ),
      }));

    case "REMOVE_BUDGET_ITEM":
      return withPlan(state, (plan) => {
        // An RRSP line comes from a salary: removing it stops the contribution.
        const fromPay = plan.budgetItems.find((item) => item.id === action.id)?.fromPay;
        const stopped =
          fromPay?.part === "own" ? { ownRrspPercent: 0 } : { employerRrspPercent: 0 };
        return {
          ...plan,
          incomeItems: fromPay
            ? plan.incomeItems.map((item) =>
                item.id === fromPay.incomeId && item.pay
                  ? { ...item, pay: { ...item.pay, ...stopped } }
                  : item,
              )
            : plan.incomeItems,
          budgetItems: plan.budgetItems.filter((item) => item.id !== action.id),
        };
      });

    case "MOVE_BUDGET_ITEM":
      return withPlan(state, (plan) => {
        const moving = plan.budgetItems.find((item) => item.id === action.id);
        if (!moving) return plan;

        const targetItems = plan.budgetItems
          .filter(
            (item) => item.categoryId === action.categoryId && item.id !== action.id,
          )
          .sort((a, b) => a.sortOrder - b.sortOrder);

        const insertIndex =
          action.index === undefined
            ? targetItems.length
            : Math.max(0, Math.min(action.index, targetItems.length));

        const currentIndex = targetItems.filter(
          (item) => item.sortOrder < moving.sortOrder,
        ).length;
        if (moving.categoryId === action.categoryId && currentIndex === insertIndex) {
          return plan;
        }

        const updatedMoving: BudgetLineItem = {
          ...moving,
          categoryId: action.categoryId,
        };

        const reordered = [
          ...targetItems.slice(0, insertIndex),
          updatedMoving,
          ...targetItems.slice(insertIndex),
        ].map((item, index) => ({ ...item, sortOrder: index }));

        const reorderedIds = new Set(reordered.map((item) => item.id));

        return {
          ...plan,
          budgetItems: [
            ...plan.budgetItems.filter(
              (item) => item.id !== action.id && !reorderedIds.has(item.id),
            ),
            ...reordered,
          ],
        };
      });

    case "SAVE_SCENARIO":
      return withPlan(state, (plan) => {
        const scenarios = plan.scenarios ?? [];
        const isNew = !scenarios.some((scenario) => scenario.id === action.scenario.id);
        return {
          ...plan,
          scenarios: isNew
            ? [...scenarios, action.scenario]
            : scenarios.map((scenario) => (scenario.id === action.scenario.id ? action.scenario : scenario)),
        };
      });

    case "REMOVE_SCENARIO":
      return withPlan(state, (plan) => ({
        ...plan,
        scenarios: plan.scenarios?.filter((scenario) => scenario.id !== action.id),
      }));

    case "SET_SELECTED_CATEGORY":
      return {
        ...state,
        currentPlan: { ...state.currentPlan, selectedCategoryId: action.categoryId },
      };

    case "CLEAR_ALL":
      return {
        ...state,
        currentPlan: {
          ...createDefaultPlan(),
          // Net worth assumptions outlive the plan; target display belongs to its categories.
          settings: { ...state.currentPlan.settings, showTargets: undefined },
        },
        revision: state.revision + 1,
      };

    case "IMPORT_PLAN":
      return {
        ...state,
        currentPlan: {
          ...action.plan,
          name: action.plan.name ?? state.currentPlan.name,
          // Net worth assumptions are yours, not the shared plan's.
          settings: state.currentPlan.settings,
        },
        revision: state.revision + 1,
      };

    case "RESTORE_BACKUP": {
      const existing = new Set(state.savedBudgets.map((budget) => budget.id));
      return {
        ...state,
        currentPlan: action.plan,
        savedBudgets: [
          ...state.savedBudgets,
          ...action.savedBudgets.filter((budget) => !existing.has(budget.id)),
        ],
        spending: mergeSpending(action.spending, state.spending),
        revision: state.revision + 1,
      };
    }

    case "SET_CURRENT_BUDGET_NAME":
      return withPlan(state, (plan) => ({ ...plan, name: action.name }));

    case "SAVE_CURRENT_BUDGET":
      return {
        ...state,
        currentPlan: { ...state.currentPlan, name: action.budgetName },
        savedBudgets: [action.budget, ...state.savedBudgets],
        revision: state.revision + 1,
      };

    case "LOAD_SAVED_BUDGET": {
      const budget = state.savedBudgets.find((item) => item.id === action.budgetId);
      if (!budget) return state;
      const plan = planFromSerialized(budget.data);
      plan.name = budget.name;
      plan.settings = state.currentPlan.settings;
      plan.scenarios = budget.scenarios;
      return {
        ...state,
        currentPlan: syncPay(plan),
        revision: state.revision + 1,
      };
    }

    case "RENAME_SAVED_BUDGET":
      return {
        ...state,
        savedBudgets: state.savedBudgets.map((budget) =>
          budget.id === action.budget.id ? action.budget : budget,
        ),
        revision: state.revision + 1,
      };

    case "DELETE_SAVED_BUDGET":
      return {
        ...state,
        savedBudgets: state.savedBudgets.filter(
          (budget) => budget.id !== action.budgetId,
        ),
        revision: state.revision + 1,
      };

    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// Undo history
//
// Every edit to the current plan can be undone. Saved budgets are separate
// documents, so the only change to them in history is a deletion.
// ---------------------------------------------------------------------------

const HISTORY_LIMIT = 100;

interface HistoryEntry {
  plan: BudgetPlan;
  spending?: SpendingLog;
  label: string;
  deletedBudget?: SavedBudget;
  /** The run of changes this undoes as one. */
  runId?: string;
  /** Changes that the account made by itself, which it also has to take back. */
  changes?: string[];
}

/** An undo or redo that the page shows already, and the account still has to do. */
export interface Owed {
  changes: string[];
  isUndo: boolean;
  from: SpendingLog;
  to: SpendingLog;
}

export interface BudgetNotice {
  id: number;
  message: string;
  canUndo: boolean;
}

export interface HistoryState {
  store: BudgetStoreState;
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** Edits sharing a key (one slider drag, one field) undo as one step. */
  coalesceKey: string | null;
  notice: BudgetNotice | null;
  noticeCount: number;
  /** While the assistant works, everything it changes becomes one step to undo. */
  run?: { id: string; label: string; hasEntry: boolean } | null;
  /** Oldest first. */
  owed: Owed[];
}

type HistoryAction =
  | BudgetAction
  | UpdateSpendingAction
  | AccountChangeAction
  | SettleAction
  | { type: "UNDO" }
  | { type: "REDO" }
  | { type: "BEGIN_RUN"; id: string; label: string }
  | { type: "END_RUN" };

/** Past-tense description, plus whether it deserves a toast of its own. */
function describeAction(
  store: BudgetStoreState,
  action: BudgetAction,
): { label: string; announce: boolean } {
  const plan = store.currentPlan;
  const itemLabel = (id: string) =>
    [...plan.budgetItems, ...plan.incomeItems].find((item) => item.id === id)?.label ??
    "item";
  const categoryName = (id: string) =>
    plan.categories.find((category) => category.id === id)?.name ?? "category";
  const quiet = (label: string) => ({ label, announce: false });
  const loud = (label: string) => ({ label, announce: true });

  switch (action.type) {
    case "ADD_INCOME_ITEM":
    case "ADD_BUDGET_ITEM":
      return quiet(`Added ${action.item.label} ${formatMoney(action.item.amount)}`);
    case "UPDATE_INCOME_ITEM":
    case "UPDATE_BUDGET_ITEM":
      return quiet(`Changed ${itemLabel(action.id)}`);
    case "SET_SALARY":
      return quiet(
        `${plan.incomeItems.some((item) => item.id === action.id) ? "Changed" : "Added"} ${action.label}`,
      );
    case "SET_DEBT":
      return quiet(
        `${plan.budgetItems.some((item) => item.id === action.item.id) ? "Changed" : "Added"} ${action.item.label}`,
      );
    case "REMOVE_DEBT":
      return loud(`Stopped tracking what’s owed on ${itemLabel(action.id)}`);
    case "SET_ASSET":
      return quiet(
        `${plan.settings.assets?.some((asset) => asset.id === action.asset.id) ? "Changed" : "Added"} ${action.asset.label}`,
      );
    case "REMOVE_ASSET":
      return loud(
        `Removed ${plan.settings.assets?.find((asset) => asset.id === action.id)?.label ?? "asset"}`,
      );
    case "REMOVE_INCOME_ITEM":
    case "REMOVE_BUDGET_ITEM":
      return loud(`Removed ${itemLabel(action.id)}`);
    case "MOVE_BUDGET_ITEM":
      return quiet(`Moved ${itemLabel(action.id)}`);
    case "ADD_CATEGORY":
      return quiet(`Added ${action.category.name}`);
    case "RENAME_CATEGORY":
      return quiet(`Renamed ${categoryName(action.categoryId)}`);
    case "DELETE_CATEGORY":
      return loud(`Deleted ${categoryName(action.categoryId)}`);
    case "MOVE_CATEGORY":
    case "REORDER_CATEGORIES":
      return quiet("Moved category");
    case "CLEAR_ALL":
      return loud("Cleared the plan");
    case "IMPORT_PLAN":
      return loud(action.message ?? "Opened a shared plan");
    case "RESTORE_BACKUP":
      return loud("Restored your backup");
    case "LOAD_SAVED_BUDGET":
      return loud(
        `Opened ${store.savedBudgets.find((budget) => budget.id === action.budgetId)?.name ?? "saved plan"}`,
      );
    case "DELETE_SAVED_BUDGET":
      return loud(
        `Deleted ${store.savedBudgets.find((budget) => budget.id === action.budgetId)?.name ?? "saved plan"}`,
      );
    case "SAVE_SCENARIO": {
      const existing = plan.scenarios?.find((scenario) => scenario.id === action.scenario.id);
      return quiet(existing ? `Changed ${existing.label}` : `Added ${action.scenario.label}`);
    }
    case "REMOVE_SCENARIO":
      return loud(
        `Removed ${plan.scenarios?.find((scenario) => scenario.id === action.id)?.label ?? "scenario"}`,
      );
    case "UPDATE_CATEGORY_TARGET":
    case "SET_CATEGORY_TARGETS":
      return quiet("Changed targets");
    default:
      return quiet("Changed the plan");
  }
}

function isUndoable(action: BudgetAction): boolean {
  switch (action.type) {
    case "HYDRATE":
    case "SET_SELECTED_CATEGORY":
    case "SAVE_CURRENT_BUDGET":
    case "RENAME_SAVED_BUDGET":
      return false;
    case "SET_CURRENT_BUDGET_NAME":
      return !action.automatic;
    default:
      return true;
  }
}

export function createHistory(store: BudgetStoreState): HistoryState {
  return {
    store,
    past: [],
    future: [],
    coalesceKey: null,
    notice: null,
    noticeCount: 0,
    owed: [],
  };
}

function toEntry(store: BudgetStoreState, label: string): HistoryEntry {
  return { plan: store.currentPlan, spending: store.spending, label };
}

export function historyReducer(state: HistoryState, action: HistoryAction): HistoryState {
  if (action.type === "BEGIN_RUN") {
    return { ...state, run: { id: action.id, label: action.label, hasEntry: false }, coalesceKey: null };
  }
  if (action.type === "END_RUN") return { ...state, run: null, coalesceKey: null };

  // Loading another month at the same revision isn't a user edit. Give every
  // undo/redo snapshot the additional rows so undo never deletes an unseen month.
  if (action.type === "HYDRATE" && action.extend && action.storeState.spending) {
    const incoming = action.storeState.spending;
    const before = state.store.spending ?? EMPTY_SPENDING;
    const known = new Set(before.transactions.map(row => row.id));
    const added = incoming.transactions.filter(row => !known.has(row.id));
    const extended = new Map<SpendingLog, SpendingLog>([[before, incoming]]);
    const expand = (old: SpendingLog = EMPTY_SPENDING) => {
      if (!extended.has(old)) {
        const ids = new Set(old.transactions.map(row => row.id));
        extended.set(old, { ...old, transactions: [...old.transactions, ...added.filter(row => !ids.has(row.id))],
          names: { ...incoming.names, ...old.names } });
      }
      return extended.get(old)!;
    };
    return { ...mapSpending(state, expand), store: action.storeState };
  }
  if (action.type === "SETTLE") return settle(state, action);

  const next = reduceOne(state, action);
  const { run } = state;
  if (!run || next === state) return next;
  // The step it had been adding to is gone
  if (["UNDO", "REDO", "HYDRATE"].includes(action.type)) return { ...next, run: { ...run, hasEntry: false } };
  if (action.type === "ACCOUNT_CHANGE" && run.hasEntry) {
    const own = state.past.findLastIndex(({ runId }) => runId === run.id);
    if (own >= 0) {
      const past = state.past.map((entry, index) => (index === own ? { ...entry, changes: [...(entry.changes ?? []), action.id] } : entry));
      return { ...next, past, run, notice: null };
    }
  }
  const entry = next.past.at(-1);
  // A deleted saved plan has a step of its own to come back with
  if (next.past === state.past || !entry || entry.deletedBudget) return { ...next, run };
  return {
    ...next,
    past: run.hasEntry ? state.past : [...next.past.slice(0, -1), { ...entry, label: run.label, runId: run.id }],
    run: { ...run, hasEntry: true },
    coalesceKey: null,
    notice: null,
  };
}

/** The same history with every version of the purchases put through `change`. */
function mapSpending(state: HistoryState, change: (log: SpendingLog | undefined) => SpendingLog): HistoryState {
  const inEntry = (entry: HistoryEntry) => ({ ...entry, spending: change(entry.spending) });
  return {
    ...state,
    store: { ...state.store, spending: change(state.store.spending) },
    past: state.past.map(inEntry), future: state.future.map(inEntry),
    owed: state.owed.map((owed) => ({ ...owed, from: change(owed.from), to: change(owed.to) })),
  };
}

/**
 * What the page showed right away was a guess: somebody may have changed some of it since.
 * Only what is still as the guess left it follows, everywhere it's remembered.
 */
function settle(state: HistoryState, { owed, delta, message }: SettleAction): HistoryState {
  const settled = new Map<SpendingLog | undefined, SpendingLog>();
  const follow = (log: SpendingLog = EMPTY_SPENDING) => {
    if (!settled.has(log)) settled.set(log, delta ? applyDelta(log, delta, owed.to) : takeBack(log, owed.to, owed.from));
    return settled.get(log)!;
  };
  const noticeCount = state.noticeCount + (message ? 1 : 0);
  return {
    ...mapSpending({ ...state, owed: state.owed.slice(1) }, follow), noticeCount,
    ...(message && { notice: { id: noticeCount, message, canUndo: false } }),
  };
}

function reduceOne(
  state: HistoryState,
  action: Exclude<HistoryAction, { type: "BEGIN_RUN" | "END_RUN" | "SETTLE" }>,
): HistoryState {
  if (action.type === "UNDO" || action.type === "REDO") {
    const isUndo = action.type === "UNDO";
    const source = isUndo ? state.past : state.future;
    const entry = source[source.length - 1];
    if (!entry) return state;

    const { store } = state;
    const { deletedBudget } = entry;
    let savedBudgets = store.savedBudgets;
    if (deletedBudget) {
      savedBudgets = savedBudgets.filter((budget) => budget.id !== deletedBudget.id);
      if (isUndo) savedBudgets = [deletedBudget, ...savedBudgets];
    }

    const mirrored: HistoryEntry = {
      ...entry,
      plan: store.currentPlan,
      spending: store.spending,
    };
    const noticeCount = state.noticeCount + 1;
    return {
      ...state,
      store: {
        currentPlan: entry.plan,
        savedBudgets,
        revision: store.revision + 1,
        spending: entry.spending,
      },
      past: isUndo ? state.past.slice(0, -1) : [...state.past, mirrored],
      future: isUndo ? [...state.future, mirrored] : state.future.slice(0, -1),
      coalesceKey: null,
      notice: {
        id: noticeCount,
        message: `${isUndo ? "Undid" : "Redid"}: ${entry.label}`,
        canUndo: false,
      },
      noticeCount,
      owed: !entry.changes ? state.owed : [...state.owed, {
        changes: entry.changes, isUndo, from: store.spending ?? EMPTY_SPENDING, to: entry.spending ?? EMPTY_SPENDING,
      }],
    };
  }

  if (action.type === "ACCOUNT_CHANGE") {
    const { spending = EMPTY_SPENDING } = state.store;
    return {
      ...state,
      store: { ...state.store, spending: applyDelta(spending, action.delta, action.from), revision: state.store.revision + 1 },
      past: [...state.past, { ...toEntry(state.store, action.label), changes: [action.id] }].slice(-HISTORY_LIMIT),
      future: [], coalesceKey: null, notice: null,
    };
  }

  if (action.type === "HYDRATE") {
    const { message } = action;
    const noticeCount = state.noticeCount + (message ? 1 : 0);
    // Undoing past what just came in would take it out again, so an older message only stays as words
    const notice = message
      ? { id: noticeCount, message, canUndo: false }
      : state.notice && { ...state.notice, canUndo: false };
    return { ...createHistory(action.storeState), noticeCount, notice };
  }

  if (action.type === "UPDATE_SPENDING") {
    const noticeCount = action.announce ? state.noticeCount + 1 : state.noticeCount;
    return {
      ...state,
      store: {
        ...state.store,
        currentPlan: action.plan ?? state.store.currentPlan,
        spending: action.spending,
        revision: state.store.revision + 1,
      },
      past: [...state.past, toEntry(state.store, action.label)].slice(-HISTORY_LIMIT),
      future: [],
      coalesceKey: null,
      notice: action.announce ? { id: noticeCount, message: action.label, canUndo: true } : null,
      noticeCount,
    };
  }

  const store = budgetReducer(state.store, action);
  if (store === state.store) return state;
  if (!isUndoable(action)) return { ...state, store };

  const coalesceKey = "coalesceKey" in action ? action.coalesceKey ?? null : null;
  if (coalesceKey !== null && coalesceKey === state.coalesceKey) {
    return { ...state, store };
  }

  const { label, announce } = describeAction(state.store, action);
  const entry = toEntry(state.store, label);
  if (action.type === "DELETE_SAVED_BUDGET") {
    entry.deletedBudget = state.store.savedBudgets.find(
      (budget) => budget.id === action.budgetId,
    );
  }

  const noticeCount = announce ? state.noticeCount + 1 : state.noticeCount;
  return {
    ...state,
    store,
    past: [...state.past, entry].slice(-HISTORY_LIMIT),
    future: [],
    coalesceKey,
    // A new edit makes an older "Undo" offer point at the wrong step.
    notice: announce ? { id: noticeCount, message: label, canUndo: true } : null,
    noticeCount,
  };
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export interface BudgetContextType {
  state: BudgetPlan;
  savedBudgets: SavedBudget[];
  isHydrated: boolean;

  /** What was actually spent. Never part of a share link or saved plan. */
  spending: SpendingLog;
  updateSpending: (spending: SpendingLog, label: string, options?: { announce?: boolean; plan?: BudgetPlan }) => void;
  /** Takes over what the account changed by itself, as one step to undo. */
  followAccount: (id: string, label: string, from: SpendingLog, delta: PurchaseDelta) => void;
  /** Undone or redone here, and not in the account yet. */
  owed: Owed[];
  settleOwed: (owed: Owed, delta: PurchaseDelta | null, message?: string) => void;

  // income
  addIncomeItem: (label: string, amount: number) => void;
  updateIncomeItem: (
    id: string,
    label: string,
    amount: number,
    coalesceKey?: string,
  ) => void;
  removeIncomeItem: (id: string) => void;
  /** Add a salary entered before tax, or turn the income item `id` into one. */
  setSalary: (id: string | null, label: string, pay: PayDetails) => void;
  /** Track what's owed on a new payment, or on the budget item `id`. */
  setDebt: (id: string | null, payment: DebtPayment) => void;
  /** Forget what's owed but keep the payment, if there is one. */
  removeDebt: (id: string) => void;
  /**
   * Add something you own, or change the asset `id`. `isUnlisted` takes a new
   * one out of the net worth typed in earlier, so it isn't counted twice.
   */
  setAsset: (id: string | null, asset: Omit<Asset, "id">, isUnlisted?: boolean) => void;
  removeAsset: (id: string) => void;

  // categories
  addCategory: (
    name: string,
    options?: { targetPercentage?: number; parentCategoryId?: string | null },
  ) => BudgetCategory;
  renameCategory: (categoryId: string, name: string) => void;
  deleteCategory: (
    categoryId: string,
    behavior: "keep" | "delete",
    childBehavior?: "promote" | "delete-subtree",
  ) => void;
  moveCategory: (
    categoryId: string,
    newParentId: string | null,
    index?: number,
  ) => boolean;
  reorderCategories: (
    parentId: string | null,
    orderedCategoryIds: string[],
  ) => void;
  updateCategoryTarget: (categoryId: string, targetPercentage: number) => void;
  setCategoryTargets: (targets: Record<string, number>, coalesceKey?: string) => void;
  setCategoryKind: (categoryId: string, kind: CategoryKind) => void;
  updateCategoryLook: (categoryId: string, look: CategoryLook) => void;
  updateSettings: (settings: Partial<BudgetPlanSettings>, coalesceKey?: string) => void;

  // budget items
  addBudgetItem: (categoryId: string | null, label: string, amount: number) => void;
  updateBudgetItem: (
    id: string,
    label: string,
    amount: number,
    coalesceKey?: string,
  ) => void;
  removeBudgetItem: (id: string) => void;
  moveBudgetItem: (id: string, categoryId: string | null, index?: number) => void;

  // decisions tried in the Lab
  /** Add a scenario, or replace the one with the same id. */
  saveScenario: (scenario: Scenario, coalesceKey?: string) => void;
  removeScenario: (id: string) => void;

  // selection
  setSelectedCategory: (categoryId: string | SpecialSelectionId | null) => void;

  // totals
  getTotalIncome: () => number;
  getTotalBudgeted: () => number;
  getUnbudgetedAmount: () => number;
  getTotalForCategory: (categoryId: string | null) => number;
  getSubtreeTotalForCategory: (categoryId: string) => number;
  getEffectiveTargetForCategory: (categoryId: string) => number;

  // history
  undo: () => void;
  redo: () => void;
  /** Everything from here to `endRun` undoes as one step. */
  beginRun: (id: string, label: string) => void;
  endRun: () => void;
  /** The run that Undo would take back now, if that's what comes next. */
  lastRunId: string | null;
  canUndo: boolean;
  canRedo: boolean;
  notice: BudgetNotice | null;
  /** The browser refused to store the latest changes. */
  persistFailed: boolean;

  // data ops
  createBackup: () => string;
  restoreBackup: (text: string) => boolean;
  /** Swaps in what was saved elsewhere, as if it had been here all along. */
  openStored: (
    stored: Pick<BudgetStoreState, "currentPlan" | "savedBudgets" | "spending">,
    /** Something to say about it. */
    message?: string,
    extend?: boolean,
  ) => void;
  clearAllData: () => void;
  importBudget: (data: AnySerializedBudget) => void;
  /** Swap in made-up numbers. A plan of your own is saved first. */
  openSamplePlan: () => void;
  exportBudget: () => SerializedBudgetV4;
  setCurrentBudgetName: (name: string | undefined) => void;
  saveCurrentBudget: (name?: string) => SavedBudget;
  loadSavedBudget: (id: string) => boolean;
  renameSavedBudget: (id: string, newName: string) => SavedBudget | null;
  deleteSavedBudget: (id: string) => boolean;
  getSavedBudgetById: (id: string) => SavedBudget | null;
}

export interface DebtPayment {
  label: string;
  /** Monthly payment. */
  amount: number;
  debt: DebtDetails;
  /** Where the payment goes. Unset keeps the category of one already in the plan. */
  categoryId?: string | null;
}

const BudgetContext = createContext<BudgetContextType | undefined>(undefined);

export function BudgetProvider({ children }: { children: ReactNode }) {
  const isHydrated = useIsHydrated();
  // Mounted in the browser, start from the stored plan, so an empty one never
  // flashes up first. Mounted by the server, the effect below loads it.
  const [history, dispatch] = useReducer(historyReducer, isHydrated, (canReadStorage) =>
    createHistory(canReadStorage ? loadStoreFromStorage() : createInitialStoreState()),
  );
  const storeState = history.store;
  const [persistFailed, setPersistFailed] = useState(false);
  const hasLoadedFromStorage = useRef(isHydrated);
  const latestStoreStateRef = useRef(storeState);
  const persistTimeoutRef = useRef<number | null>(null);
  const pendingSlicesRef = useRef({ currentPlan: false, savedBudgets: false, spending: false });
  const lastPersistedRevisionRef = useRef(storeState.revision);
  const lastPersistedCurrentRef = useRef(storeState.currentPlan);
  const lastPersistedSavedBudgetsRef = useRef(storeState.savedBudgets);
  const { spending = EMPTY_SPENDING } = storeState;
  const lastPersistedSpendingRef = useRef(spending);

  useEffect(() => {
    latestStoreStateRef.current = storeState;
  }, [storeState]);

  const flushPersistedState = useCallback(() => {
    if (!hasLoadedFromStorage.current || typeof window === "undefined" || isDeviceForgotten() || inAccount()) {
      return;
    }

    const nextState = latestStoreStateRef.current;
    const pending = pendingSlicesRef.current;

    if (
      !pending.currentPlan &&
      !pending.savedBudgets &&
      !pending.spending &&
      nextState.revision === lastPersistedRevisionRef.current
    ) {
      return;
    }

    try {
      if (pending.currentPlan) {
        window.localStorage.setItem(
          CURRENT_PLAN_STORAGE_KEY,
          JSON.stringify(toPersistedCurrentPlan(nextState.currentPlan)),
        );
        lastPersistedCurrentRef.current = nextState.currentPlan;
      }

      if (pending.savedBudgets) {
        window.localStorage.setItem(
          SAVED_PLANS_STORAGE_KEY,
          JSON.stringify(toPersistedSavedPlans(nextState.savedBudgets)),
        );
        lastPersistedSavedBudgetsRef.current = nextState.savedBudgets;
      }

      // After the plan, so a full browser still keeps the plan itself.
      if (pending.spending) {
        const nextSpending = nextState.spending ?? EMPTY_SPENDING;
        window.localStorage.setItem(SPENDING_STORAGE_KEY, JSON.stringify(nextSpending));
        lastPersistedSpendingRef.current = nextSpending;
      }

      if (pending.currentPlan || pending.savedBudgets || pending.spending) {
        window.localStorage.setItem(
          APP_STATE_META_STORAGE_KEY,
          JSON.stringify(toPersistedMeta(nextState.revision)),
        );
      }

      pendingSlicesRef.current = { currentPlan: false, savedBudgets: false, spending: false };
      lastPersistedRevisionRef.current = nextState.revision;
      setPersistFailed(false);
    } catch (error) {
      setPersistFailed(true);
      console.error("Failed to persist budget data:", error);
    }
  }, []);

  // Load from localStorage after hydration (client-side only)
  useEffect(() => {
    if (!isHydrated || hasLoadedFromStorage.current) {
      return;
    }

    hasLoadedFromStorage.current = true;

    const hydratedStoreState = loadStoreFromStorage();
    latestStoreStateRef.current = hydratedStoreState;
    lastPersistedRevisionRef.current = hydratedStoreState.revision;
    lastPersistedCurrentRef.current = hydratedStoreState.currentPlan;
    lastPersistedSavedBudgetsRef.current = hydratedStoreState.savedBudgets;
    lastPersistedSpendingRef.current = hydratedStoreState.spending ?? EMPTY_SPENDING;
    pendingSlicesRef.current = { currentPlan: false, savedBudgets: false, spending: false };

    dispatch({ type: "HYDRATE", storeState: hydratedStoreState });
  }, [isHydrated]);

  // Debounced persistence for app state mutations
  useEffect(() => {
    if (!isHydrated || !hasLoadedFromStorage.current || inAccount()) {
      return;
    }

    if (storeState.revision === lastPersistedRevisionRef.current) {
      return;
    }

    if (storeState.currentPlan !== lastPersistedCurrentRef.current) {
      pendingSlicesRef.current.currentPlan = true;
    }

    if (storeState.savedBudgets !== lastPersistedSavedBudgetsRef.current) {
      pendingSlicesRef.current.savedBudgets = true;
    }

    if ((storeState.spending ?? EMPTY_SPENDING) !== lastPersistedSpendingRef.current) {
      pendingSlicesRef.current.spending = true;
    }

    if (!Object.values(pendingSlicesRef.current).some(Boolean)) {
      return;
    }

    if (persistTimeoutRef.current !== null) {
      window.clearTimeout(persistTimeoutRef.current);
    }

    persistTimeoutRef.current = window.setTimeout(() => {
      persistTimeoutRef.current = null;
      flushPersistedState();
    }, PERSIST_DEBOUNCE_MS);

    return () => {
      if (persistTimeoutRef.current !== null) {
        window.clearTimeout(persistTimeoutRef.current);
        persistTimeoutRef.current = null;
      }
    };
  }, [flushPersistedState, isHydrated, storeState]);

  // Flush pending writes when the tab is hidden or closed, or on unmount
  useEffect(() => {
    if (!isHydrated) {
      return;
    }

    const handleBeforeUnload = () => {
      if (persistTimeoutRef.current !== null) {
        window.clearTimeout(persistTimeoutRef.current);
        persistTimeoutRef.current = null;
      }
      flushPersistedState();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== "hidden") {
        return;
      }
      if (persistTimeoutRef.current !== null) {
        window.clearTimeout(persistTimeoutRef.current);
        persistTimeoutRef.current = null;
      }
      flushPersistedState();
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      // Leaving the page inside the app is no
      // reason to lose the last edit either.
      flushPersistedState();
    };
  }, [flushPersistedState, isHydrated]);

  // Live sync with changes from other tabs using shared revision metadata
  useEffect(() => {
    if (!isHydrated) {
      return;
    }

    const handleStorageChange = (event: StorageEvent) => {
      if (inAccount() || event.key !== APP_STATE_META_STORAGE_KEY || event.newValue === null) {
        return;
      }

      const incomingMeta = parsePersistedMeta(event.newValue);
      if (!incomingMeta) return;
      if (incomingMeta.revision <= latestStoreStateRef.current.revision) return;

      const incomingPlan = parsePersistedCurrentPlan(
        window.localStorage.getItem(CURRENT_PLAN_STORAGE_KEY),
      );
      if (!incomingPlan) return;

      const incomingSavedBudgets =
        parsePersistedSavedPlans(window.localStorage.getItem(SAVED_PLANS_STORAGE_KEY)) || [];

      const incomingStoreState: BudgetStoreState = {
        currentPlan: incomingPlan,
        savedBudgets: incomingSavedBudgets,
        revision: incomingMeta.revision,
        spending: loadSpending(),
      };

      if (hasPlanData(incomingStoreState.currentPlan) && !incomingStoreState.currentPlan.name) {
        incomingStoreState.currentPlan.name = generateBudgetName();
      }

      if (persistTimeoutRef.current !== null) {
        window.clearTimeout(persistTimeoutRef.current);
        persistTimeoutRef.current = null;
      }

      pendingSlicesRef.current = { currentPlan: false, savedBudgets: false, spending: false };
      latestStoreStateRef.current = incomingStoreState;
      lastPersistedRevisionRef.current = incomingStoreState.revision;
      lastPersistedCurrentRef.current = incomingStoreState.currentPlan;
      lastPersistedSavedBudgetsRef.current = incomingStoreState.savedBudgets;
      lastPersistedSpendingRef.current = incomingStoreState.spending ?? EMPTY_SPENDING;
      dispatch({ type: "HYDRATE", storeState: incomingStoreState });
    };

    window.addEventListener("storage", handleStorageChange);
    return () => window.removeEventListener("storage", handleStorageChange);
  }, [isHydrated]);

  // Keep a usable default name whenever a budget has data.
  useEffect(() => {
    if (
      !hasLoadedFromStorage.current ||
      !hasPlanData(storeState.currentPlan) ||
      storeState.currentPlan.name
    ) {
      return;
    }

    dispatch({
      type: "SET_CURRENT_BUDGET_NAME",
      name: generateBudgetName(),
      automatic: true,
    });
  }, [storeState.currentPlan]);

  const plan = storeState.currentPlan;

  // --- income ---
  const addIncomeItem = useCallback((label: string, amount: number) => {
    dispatch({
      type: "ADD_INCOME_ITEM",
      item: {
        id: createId(),
        label,
        amount,
        sortOrder: nextIncomeSortOrder(latestStoreStateRef.current.currentPlan),
      },
    });
  }, []);

  const updateIncomeItem = useCallback(
    (id: string, label: string, amount: number, coalesceKey?: string) => {
      dispatch({ type: "UPDATE_INCOME_ITEM", id, label, amount, coalesceKey });
    },
    [],
  );

  const removeIncomeItem = useCallback((id: string) => {
    dispatch({ type: "REMOVE_INCOME_ITEM", id });
  }, []);

  const setSalary = useCallback((id: string | null, label: string, pay: PayDetails) => {
    dispatch({ type: "SET_SALARY", id: id ?? createId(), label, pay });
  }, []);

  const setDebt = useCallback(
    (
      id: string | null,
      { categoryId, ...payment }: DebtPayment,
    ) => {
      const plan = latestStoreStateRef.current.currentPlan;
      const existing = plan.budgetItems.find((item) => item.id === id);
      const nextCategoryId =
        payment.amount === 0 ? null : categoryId === undefined ? (existing?.categoryId ?? null) : categoryId;
      const hasMoved = !existing || existing.categoryId !== nextCategoryId;
      dispatch({
        type: "SET_DEBT",
        item: {
          ...(existing ?? { id: createId() }),
          ...payment,
          categoryId: nextCategoryId,
          sortOrder: hasMoved ? nextItemSortOrder(plan, nextCategoryId) : existing.sortOrder,
        },
      });
    },
    [],
  );

  const removeDebt = useCallback((id: string) => dispatch({ type: "REMOVE_DEBT", id }), []);

  const setAsset = useCallback(
    (id: string | null, asset: Omit<Asset, "id">, isUnlisted?: boolean) =>
      dispatch({ type: "SET_ASSET", asset: { ...asset, id: id ?? createId() }, isUnlisted }),
    [],
  );

  const removeAsset = useCallback((id: string) => dispatch({ type: "REMOVE_ASSET", id }), []);

  // --- categories ---
  const addCategory = useCallback(
    (
      name: string,
      options?: { targetPercentage?: number; parentCategoryId?: string | null },
    ) => {
      const category = createCategory(latestStoreStateRef.current.currentPlan, name, {
        targetPercentage: options?.targetPercentage,
        parentCategoryId: options?.parentCategoryId ?? null,
      });
      dispatch({ type: "ADD_CATEGORY", category });
      return category;
    },
    [],
  );

  const renameCategory = useCallback((categoryId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    dispatch({ type: "RENAME_CATEGORY", categoryId, name: trimmed });
  }, []);

  const deleteCategory = useCallback(
    (
      categoryId: string,
      behavior: "keep" | "delete",
      childBehavior: "promote" | "delete-subtree" = "promote",
    ) => {
      dispatch({ type: "DELETE_CATEGORY", categoryId, behavior, childBehavior });
    },
    [],
  );

  const moveCategory = useCallback(
    (categoryId: string, newParentId: string | null, index?: number): boolean => {
      const categories = latestStoreStateRef.current.currentPlan.categories;
      if (wouldCreateCycle(categories, categoryId, newParentId)) return false;
      dispatch({ type: "MOVE_CATEGORY", categoryId, newParentId, index });
      return true;
    },
    [],
  );

  const reorderCategories = useCallback(
    (parentId: string | null, orderedCategoryIds: string[]) => {
      dispatch({ type: "REORDER_CATEGORIES", parentId, orderedCategoryIds });
    },
    [],
  );

  const updateCategoryTarget = useCallback(
    (categoryId: string, targetPercentage: number) => {
      dispatch({ type: "UPDATE_CATEGORY_TARGET", categoryId, targetPercentage });
    },
    [],
  );

  const setCategoryTargets = useCallback(
    (targets: Record<string, number>, coalesceKey?: string) => {
      dispatch({ type: "SET_CATEGORY_TARGETS", targets, coalesceKey });
    },
    [],
  );

  const setCategoryKind = useCallback((categoryId: string, kind: CategoryKind) => {
    dispatch({ type: "SET_CATEGORY_KIND", categoryId, kind });
  }, []);

  const updateCategoryLook = useCallback((categoryId: string, look: CategoryLook) => {
    dispatch({ type: "UPDATE_CATEGORY_LOOK", categoryId, look });
  }, []);

  const updateSettings = useCallback(
    (settings: Partial<BudgetPlanSettings>, coalesceKey?: string) => {
      dispatch({ type: "UPDATE_SETTINGS", settings, coalesceKey });
    },
    [],
  );

  // --- budget items ---
  const addBudgetItem = useCallback(
    (categoryId: string | null, label: string, amount: number) => {
      dispatch({
        type: "ADD_BUDGET_ITEM",
        item: {
          id: createId(),
          label,
          amount,
          categoryId,
          sortOrder: nextItemSortOrder(latestStoreStateRef.current.currentPlan, categoryId),
        },
      });
    },
    [],
  );

  const updateBudgetItem = useCallback(
    (id: string, label: string, amount: number, coalesceKey?: string) => {
      dispatch({ type: "UPDATE_BUDGET_ITEM", id, label, amount, coalesceKey });
    },
    [],
  );

  const removeBudgetItem = useCallback((id: string) => {
    dispatch({ type: "REMOVE_BUDGET_ITEM", id });
  }, []);

  const moveBudgetItem = useCallback(
    (id: string, categoryId: string | null, index?: number) => {
      dispatch({ type: "MOVE_BUDGET_ITEM", id, categoryId, index });
    },
    [],
  );

  // --- decisions tried in the Lab ---
  const saveScenario = useCallback((scenario: Scenario, coalesceKey?: string) => {
    dispatch({ type: "SAVE_SCENARIO", scenario, coalesceKey });
  }, []);

  const removeScenario = useCallback((id: string) => {
    dispatch({ type: "REMOVE_SCENARIO", id });
  }, []);

  // --- selection ---
  const setSelectedCategory = useCallback(
    (categoryId: string | SpecialSelectionId | null) => {
      dispatch({ type: "SET_SELECTED_CATEGORY", categoryId });
    },
    [],
  );

  // --- totals ---
  const totalIncome = useMemo(() => selectTotalIncome(plan), [plan]);
  const totalBudgeted = useMemo(() => getTotalBudgeted(plan), [plan]);
  const unbudgetedAmount = totalIncome - totalBudgeted;

  const getTotalIncomeCb = useCallback(() => totalIncome, [totalIncome]);
  const getTotalBudgetedCb = useCallback(() => totalBudgeted, [totalBudgeted]);
  const getUnbudgetedAmountCb = useCallback(() => unbudgetedAmount, [unbudgetedAmount]);
  const getTotalForCategoryCb = useCallback(
    (categoryId: string | null) => getTotalForCategory(plan, categoryId),
    [plan],
  );
  const getSubtreeTotalForCategoryCb = useCallback(
    (categoryId: string) => getSubtreeItemTotal(plan, categoryId),
    [plan],
  );
  const getEffectiveTargetForCategoryCb = useCallback(
    (categoryId: string) => getEffectiveTarget(plan, categoryId),
    [plan],
  );

  // --- data ops ---
  const undo = useCallback(() => dispatch({ type: "UNDO" }), []);
  const redo = useCallback(() => dispatch({ type: "REDO" }), []);
  const beginRun = useCallback((id: string, label: string) => dispatch({ type: "BEGIN_RUN", id, label }), []);
  const endRun = useCallback(() => dispatch({ type: "END_RUN" }), []);

  const createBackup = useCallback((): string => {
    const { currentPlan, savedBudgets, spending: log } = latestStoreStateRef.current;
    return JSON.stringify(
      {
        app: "oversight",
        version: APP_STATE_VERSION,
        exportedAt: new Date().toISOString(),
        currentPlan,
        savedBudgets,
        spending: log,
      },
      null,
      2,
    );
  }, []);

  const restoreBackup = useCallback((text: string): boolean => {
    try {
      const parsed: unknown = JSON.parse(text);
      if (!isRecord(parsed) || parsed.app !== "oversight") return false;
      const restoredPlan = normalizePlan(parsed.currentPlan);
      if (!restoredPlan) return false;
      const restoredBudgets = Array.isArray(parsed.savedBudgets)
        ? parsed.savedBudgets
            .map(normalizeSavedBudget)
            .filter((budget): budget is SavedBudget => budget !== null)
        : [];
      dispatch({
        type: "RESTORE_BACKUP",
        plan: restoredPlan,
        savedBudgets: restoredBudgets,
        spending: normalizeSpending(parsed.spending),
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  const openStored = useCallback<BudgetContextType["openStored"]>((stored, message, extend) => {
    const { revision } = latestStoreStateRef.current;
    dispatch({ type: "HYDRATE", storeState: { ...stored, revision: revision + 1 }, message, extend });
  }, []);

  const updateSpending = useCallback(
    (
      next: SpendingLog,
      label: string,
      { announce = false, plan }: { announce?: boolean; plan?: BudgetPlan } = {},
    ) =>
      dispatch({ type: "UPDATE_SPENDING", spending: next, plan, label, announce }),
    [],
  );

  const followAccount = useCallback<BudgetContextType["followAccount"]>(
    (id, label, from, delta) => dispatch({ type: "ACCOUNT_CHANGE", id, label, from, delta }), []);
  const settleOwed = useCallback<BudgetContextType["settleOwed"]>(
    (owed, delta, message) => dispatch({ type: "SETTLE", owed, delta, message }), []);

  const clearAllData = useCallback(() => dispatch({ type: "CLEAR_ALL" }), []);

  const importBudget = useCallback((data: AnySerializedBudget) => {
    dispatch({ type: "IMPORT_PLAN", plan: planFromSerialized(data) });
  }, []);

  const exportBudget = useCallback((): SerializedBudgetV4 => serializePlan(plan), [plan]);

  const setCurrentBudgetName = useCallback((name: string | undefined) => {
    dispatch({ type: "SET_CURRENT_BUDGET_NAME", name });
  }, []);

  const saveCurrentBudget = useCallback((name?: string): SavedBudget => {
    const current = latestStoreStateRef.current.currentPlan;
    const budgetName = getBudgetNameOrDefault(name, current.name);
    const now = new Date().toISOString();
    const budget: SavedBudget = {
      id: createId(),
      name: budgetName,
      createdAt: now,
      lastModifiedAt: now,
      data: serializePlan(current, { includePrivate: true }),
      ...(current.scenarios?.length ? { scenarios: current.scenarios } : {}),
    };
    dispatch({ type: "SAVE_CURRENT_BUDGET", budget, budgetName });
    return budget;
  }, []);

  const openSamplePlan = useCallback(() => {
    const current = latestStoreStateRef.current.currentPlan;
    const isWorthKeeping = hasPlanData(current) && !isUntouchedSample(current);
    if (isWorthKeeping) saveCurrentBudget(current.name);
    dispatch({
      type: "IMPORT_PLAN",
      plan: planFromSerialized(SAMPLE_PLAN),
      message: isWorthKeeping ? "Opened the sample. Yours is saved" : "Opened the sample plan",
    });
  }, [saveCurrentBudget]);

  const loadSavedBudget = useCallback((id: string): boolean => {
    const exists = latestStoreStateRef.current.savedBudgets.some(
      (budget) => budget.id === id,
    );
    if (!exists) return false;
    dispatch({ type: "LOAD_SAVED_BUDGET", budgetId: id });
    return true;
  }, []);

  const renameSavedBudget = useCallback((id: string, newName: string): SavedBudget | null => {
    const existing = latestStoreStateRef.current.savedBudgets.find(
      (budget) => budget.id === id,
    );
    if (!existing) return null;

    const name = newName.trim();
    if (!name || name === existing.name) return existing;

    const updatedBudget: SavedBudget = {
      ...existing,
      name,
      lastModifiedAt: new Date().toISOString(),
    };
    dispatch({ type: "RENAME_SAVED_BUDGET", budget: updatedBudget });
    return updatedBudget;
  }, []);

  const deleteSavedBudget = useCallback((id: string): boolean => {
    const exists = latestStoreStateRef.current.savedBudgets.some(
      (budget) => budget.id === id,
    );
    if (!exists) return false;
    dispatch({ type: "DELETE_SAVED_BUDGET", budgetId: id });
    return true;
  }, []);

  const getSavedBudgetById = useCallback((id: string): SavedBudget | null => {
    return storeState.savedBudgets.find((budget) => budget.id === id) || null;
  }, [storeState.savedBudgets]);

  return (
    <BudgetContext.Provider
      value={{
        state: plan,
        savedBudgets: storeState.savedBudgets,
        isHydrated,
        spending,
        updateSpending, followAccount, settleOwed,
        owed: history.owed,
        addIncomeItem,
        updateIncomeItem,
        removeIncomeItem,
        setSalary,
        setDebt,
        removeDebt,
        setAsset,
        removeAsset,
        addCategory,
        renameCategory,
        deleteCategory,
        moveCategory,
        reorderCategories,
        updateCategoryTarget,
        setCategoryTargets,
        setCategoryKind,
        updateCategoryLook,
        updateSettings,
        undo,
        redo,
        beginRun,
        endRun,
        lastRunId: history.past.at(-1)?.runId ?? null,
        canUndo: history.past.length > 0,
        canRedo: history.future.length > 0,
        notice: history.notice,
        persistFailed,
        createBackup,
        restoreBackup,
        openStored,
        addBudgetItem,
        updateBudgetItem,
        removeBudgetItem,
        moveBudgetItem,
        saveScenario,
        removeScenario,
        setSelectedCategory,
        getTotalIncome: getTotalIncomeCb,
        getTotalBudgeted: getTotalBudgetedCb,
        getUnbudgetedAmount: getUnbudgetedAmountCb,
        getTotalForCategory: getTotalForCategoryCb,
        getSubtreeTotalForCategory: getSubtreeTotalForCategoryCb,
        getEffectiveTargetForCategory: getEffectiveTargetForCategoryCb,
        clearAllData,
        importBudget,
        openSamplePlan,
        exportBudget,
        setCurrentBudgetName,
        saveCurrentBudget,
        loadSavedBudget,
        renameSavedBudget,
        deleteSavedBudget,
        getSavedBudgetById,
      }}
    >
      {children}
    </BudgetContext.Provider>
  );
}

export function useBudget() {
  const context = useContext(BudgetContext);
  if (context === undefined) {
    throw new Error("useBudget must be used within a BudgetProvider");
  }
  return context;
}
