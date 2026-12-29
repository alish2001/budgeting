import { describe, expect, test } from "bun:test";
import { isCalculation, parseAmount, parseQuickEntry } from "@/lib/money-input";
import { formatDuration, getMonthlyContribution, getMonthlySpending, monthsToReach, projectNetWorth } from "@/lib/projection";
import { areTargetsShown, createDefaultPlan, getSavingsTotal, getTotalBudgeted, getTotalIncome, isSavingsCategory, planFromSerialized, serializePlan } from "@/lib/budget-plan";
import { normalizePlan } from "@/lib/budget-normalize";
import { decodeBudget, encodeBudget, extractBudgetCode, redactBudgetFromUrl } from "@/lib/budget-serialization";
import { createHistory, historyReducer } from "@/lib/budget-context";
import { isSamplePlan, isUntouchedSample, SAMPLE_PLAN } from "@/lib/sample-plan";
import { getCategoryColorByIndex, resolveCategoryColor } from "@/lib/design-language";
import { layoutFlow } from "@/lib/flow-layout";
import type { SerializedBudgetV4 } from "@/types/budget";

const SAMPLE: SerializedBudgetV4 = {
  version: 4,
  income: [{ label: "Salary", amount: 6200 }],
  categories: [
    { name: "Needs", targetPercentage: 50, items: [{ label: "Rent", amount: 1900 }, { label: "Groceries", amount: 870 }] },
    { name: "Wants", targetPercentage: 30, items: [{ label: "Dining", amount: 785 }] },
    { name: "Savings", targetPercentage: 20, items: [{ label: "401k", amount: 1020 }] },
  ],
};

describe("parseAmount", () => {
  test.each([
    ["550", 550], ["$1,250.50", 1250.5], ["1.5k", 1500], ["45*4", 180], ["(100+50)/2", 75],
    ["1200/12", 100], ["1200/yr", 100], ["1200 yearly", 100], ["1200 a year", 100], ["250 biweekly", 541.67],
    ["100/wk", 433.33], ["300/quarter", 100], ["3 x 12", 36], ["6200*30%", 1860], ["= 5+5", 10], ["80/mo", 80],
  ])("%s", (input, expected) => expect(parseAmount(input)).toBe(expected));

  test.each(["", "abc", "12 34", "5+", "10-20", "1/0", "(5", "12,50", "alert(1)"])(
    "rejects %p", (input) => expect(parseAmount(input)).toBeNull());

  test("only sums and conversions count as calculations", () => {
    expect(isCalculation("1,200")).toBe(false);
    expect(isCalculation("1200/yr")).toBe(true);
  });
});

describe("parseQuickEntry", () => {
  test.each([
    ["Groceries 550", "Groceries", 550], ["401k 620", "401k", 620], ["Route 66 gas 40", "Route 66 gas", 40],
    ["Car insurance 1200/yr", "Car insurance", 100], ["Rent 1000 + 200", "Rent", 1200], ["420 dining out", "dining out", 420],
    ["Rent: $1,900", "Rent", 1900],
  ])("%s", (input, label, amount) => expect(parseQuickEntry(input)).toEqual({ label, amount }));

  test("keeps the label when there is no amount yet", () => {
    expect(parseQuickEntry("401k match")).toEqual({ label: "401k match", amount: null });
    expect(parseQuickEntry("Groceries")).toEqual({ label: "Groceries", amount: null });
  });
});

describe("net worth projection", () => {
  test("planned savings grow net worth", () => {
    const contribution = getMonthlyContribution(planFromSerialized(SAMPLE));
    expect(contribution).toEqual({ saved: 1020, unplanned: 1625, total: 2645 });
  });

  test("a fully planned budget still grows by what it saves", () => {
    const plan = planFromSerialized({ ...SAMPLE, income: [{ label: "Salary", amount: 4575 }] });
    expect(getMonthlyContribution(plan).total).toBe(1020);
    expect(projectNetWorth({ start: 0, monthly: 1020, annualReturn: 0, months: 12 })[12]).toBe(12240);
  });

  test("unassigned items are spending, and overspending always counts", () => {
    const plan = planFromSerialized({
      ...SAMPLE, income: [{ label: "Salary", amount: 4575 }], unassigned: [{ label: "Vet", amount: 500 }],
    });
    plan.settings.keepUnplanned = false;
    expect(getMonthlyContribution(plan).total).toBe(520);
  });

  test("compounds monthly and finds milestones", () => {
    const values = projectNetWorth({ start: 1000, monthly: 0, annualReturn: 12, months: 12 });
    expect(values[12]).toBeCloseTo(1126.83, 2);
    expect(monthsToReach(1000, { start: 0, monthly: 100, annualReturn: 0 })).toBe(10);
    expect(monthsToReach(1000, { start: 0, monthly: -5, annualReturn: 0 })).toBeNull();
    expect(formatDuration(26)).toBe("2 years, 2 mo");
  });

  test("today's dollars match a projection where savings and prices both rise", () => {
    const real = projectNetWorth({ start: 5000, monthly: 800, annualReturn: 5, annualInflation: 3, months: 240 });
    let balance = 5000;
    for (let month = 1; month <= 240; month += 1) {
      const prices = 1.03 ** (month / 12);
      balance = balance * (1 + 0.05 / 12) + 800 * prices;
      expect(real[month]).toBeCloseTo(balance / prices, 4);
    }
  });

  test("cash loses value to inflation", () => {
    const values = projectNetWorth({ start: 1030, monthly: 0, annualReturn: 0, annualInflation: 3, months: 12 });
    expect(values[12]).toBeCloseTo(1000, 6);
  });

  test.each([
    [0, "21 years, 4 mo"], [2.1, "25 years, 7 mo"], [3, "28 years, 2 mo"],
  ])("work is optional on the sample plan at %p%% inflation", (annualInflation, expected) => {
    const plan = planFromSerialized(SAMPLE_PLAN);
    const months = monthsToReach(getMonthlySpending(plan) * 12 * 25, {
      start: 0, monthly: getMonthlyContribution(plan).total, annualReturn: 5, annualInflation,
    });
    expect(formatDuration(months!)).toBe(expected);
  });

  test("saved plans keep a valid inflation setting, and older ones load without it", () => {
    const plan = planFromSerialized(SAMPLE);
    const load = (settings: object) =>
      normalizePlan(JSON.parse(JSON.stringify({ ...plan, settings })))?.settings.annualInflation;
    expect(load({ annualReturn: 6 })).toBeUndefined();
    expect(load({ annualInflation: 0 })).toBe(0);
    expect(load({ annualInflation: 3.5 })).toBe(3.5);
    expect(load({ annualInflation: -200 })).toBe(0);
    expect(load({ annualInflation: "3" })).toBeUndefined();
  });
});

describe("savings categories", () => {
  test("explicit choice beats name, and children inherit", () => {
    const plan = planFromSerialized({
      ...SAMPLE,
      categories: [{
        name: "Future", targetPercentage: 0, kind: "save", items: [],
        children: [{ name: "House", targetPercentage: 0, items: [{ label: "Deposit", amount: 300 }] }],
      }, { name: "Savings", targetPercentage: 0, kind: "spend", items: [{ label: "x", amount: 50 }] },
      { name: "Sauces", targetPercentage: 0, items: [{ label: "y", amount: 9 }] }],
    });
    expect(getSavingsTotal(plan)).toBe(300);
    expect(isSavingsCategory(plan, null)).toBe(false);
    expect(serializePlan(plan).categories[0].kind).toBe("save");
  });

  test("an emergency fund is saving, an emergency expense is not", () => {
    const isSaving = (name: string) => {
      const plan = planFromSerialized({
        ...SAMPLE,
        categories: [{ name, targetPercentage: 0, items: [] }],
      });
      return isSavingsCategory(plan, plan.categories[0].id);
    };
    for (const name of ["Emergency", "🚨 Emergency", "Emergency fund", "Emergency Funds", "emergency savings", "Emergency cash"]) {
      expect([name, isSaving(name)]).toEqual([name, true]);
    }
    for (const name of ["Emergency repairs", "Emergency vet", "Emergency car repairs"]) {
      expect([name, isSaving(name)]).toEqual([name, false]);
    }
  });
});

describe("share links", () => {
  test("decode from a bare code, a new link, or an old link", () => {
    const code = encodeBudget(planFromSerialized(SAMPLE));
    for (const text of [code, `https://oversight.finance/#budget=${code}`, `https://oversight.finance/?budget=${code}&x=1`]) {
      expect(extractBudgetCode(text)).toBe(code);
      expect(decodeBudget(text)?.categories).toHaveLength(3);
    }
  });

  test("never include private assumptions", () => {
    const plan = planFromSerialized(SAMPLE);
    const code = encodeBudget(plan);
    plan.settings.currentNetWorth = 123456;
    plan.settings.annualInflation = 3.7;
    expect(encodeBudget(plan)).toBe(code);
  });

  test("are stripped from analytics URLs", () => {
    expect(redactBudgetFromUrl("https://o.f/?budget=abc")).toBe("https://o.f/");
    expect(redactBudgetFromUrl("https://o.f/?budget=abc&view=flow")).toBe("https://o.f/?view=flow");
    expect(redactBudgetFromUrl("https://o.f/?view=flow&budget=abc")).toBe("https://o.f/?view=flow");
    expect(redactBudgetFromUrl("https://o.f/#budget=abc")).toBe("https://o.f/");
  });
});

describe("undo history", () => {
  const start = () => createHistory({ currentPlan: planFromSerialized(SAMPLE), savedBudgets: [], revision: 0 });

  test("clear, undo, redo", () => {
    const initial = start();
    const cleared = historyReducer(initial, { type: "CLEAR_ALL" });
    expect(cleared.store.currentPlan.budgetItems).toHaveLength(0);
    expect(cleared.notice?.canUndo).toBe(true);
    const undone = historyReducer(cleared, { type: "UNDO" });
    expect(undone.store.currentPlan).toBe(initial.store.currentPlan);
    expect(undone.store.revision).toBeGreaterThan(cleared.store.revision);
    expect(historyReducer(undone, { type: "REDO" }).store.currentPlan.budgetItems).toHaveLength(0);
  });

  test("clearing keeps net worth settings but not the target display", () => {
    const settings = { currentNetWorth: 40_000, annualReturn: 6, annualInflation: 3, keepUnplanned: false };
    const updated = historyReducer(start(), { type: "UPDATE_SETTINGS", settings: { ...settings, showTargets: true } });
    const cleared = historyReducer(updated, { type: "CLEAR_ALL" }).store.currentPlan;
    expect(cleared.incomeItems).toHaveLength(0);
    expect(cleared.settings).toMatchObject(settings);
    expect(cleared.settings.showTargets).toBeUndefined();
  });

  test("one slider drag is one step", () => {
    let state = start();
    const item = state.store.currentPlan.budgetItems[0];
    for (const amount of [1910, 1950, 2100]) {
      state = historyReducer(state, { type: "UPDATE_BUDGET_ITEM", id: item.id, label: item.label, amount, coalesceKey: "drag-1" });
    }
    expect(state.past).toHaveLength(1);
    expect(historyReducer(state, { type: "UNDO" }).store.currentPlan.budgetItems[0].amount).toBe(1900);
  });

  test("undoing never drops a plan saved in the meantime", () => {
    const saved = (id: string) => ({ id, name: id, createdAt: "", lastModifiedAt: "", data: SAMPLE });
    let state = start();
    state = historyReducer(state, { type: "SAVE_CURRENT_BUDGET", budget: saved("a"), budgetName: "a" });
    state = historyReducer(state, { type: "DELETE_SAVED_BUDGET", budgetId: "a" });
    state = historyReducer(state, { type: "SAVE_CURRENT_BUDGET", budget: saved("b"), budgetName: "b" });
    state = historyReducer(state, { type: "UNDO" });
    expect(state.store.savedBudgets.map((budget) => budget.id).sort()).toEqual(["a", "b"]);
  });

  test("moves that change nothing leave no trace", () => {
    const state = start();
    const item = state.store.currentPlan.budgetItems[0];
    expect(historyReducer(state, { type: "MOVE_BUDGET_ITEM", id: item.id, categoryId: item.categoryId, index: 0 })).toBe(state);
  });
});

describe("flow layout", () => {
  const options = { minSlot: 20, leafGap: 4, groupGap: 16, minHeight: 420, maxLeaves: 6 };

  test("fills the height without overlaps and conserves money", () => {
    const flow = layoutFlow(planFromSerialized(SAMPLE), options)!;
    const leaves = flow.groups.flatMap((group) => group.leaves);
    expect(flow.groups.reduce((sum, group) => sum + group.value, 0)).toBe(6200);
    leaves.slice(1).forEach((leaf, index) =>
      expect(leaf.slotY).toBeGreaterThanOrEqual(leaves[index].slotY + leaves[index].slotHeight));
    const last = leaves[leaves.length - 1];
    expect(last.slotY + last.slotHeight).toBeCloseTo(flow.height, 0);
  });

  test("overspending shows what isn't covered; empty plans have no flow", () => {
    const flow = layoutFlow(planFromSerialized({ ...SAMPLE, income: [{ label: "Job", amount: 4000 }] }), options)!;
    expect(flow.sources.at(-1)).toMatchObject({ id: "shortfall", value: 575 });
    expect(layoutFlow(planFromSerialized({ version: 4, income: [], categories: [] }), options)).toBeNull();
  });
});

describe("sample plan", () => {
  const plan = planFromSerialized(SAMPLE_PLAN);

  test("has targets that add up and money left over", () => {
    const targets = plan.categories.reduce((sum, category) => sum + category.targetPercentage, 0);
    expect(targets).toBe(100);
    expect(getTotalIncome(plan)).toBeGreaterThan(getTotalBudgeted(plan));
  });

  test("knows when it has been changed", () => {
    expect(isUntouchedSample(plan)).toBe(true);
    const edited = { ...plan, budgetItems: plan.budgetItems.slice(1) };
    expect(isSamplePlan(edited)).toBe(true);
    expect(isUntouchedSample(edited)).toBe(false);
  });

  test("keeps top-level colours in order when there are subcategories", () => {
    const colors = plan.categories
      .filter((category) => category.parentCategoryId === null)
      .map((category) => category.colorToken);
    expect(colors).toEqual(createDefaultPlan().categories.map((category) => category.colorToken));
  });
});

describe("optional targets", () => {
  const plan = createDefaultPlan();
  const withNeedsAt = (targetPercentage: number) => ({
    ...plan,
    categories: plan.categories.map((category, index) =>
      index === 0 ? { ...category, targetPercentage } : category,
    ),
  });

  test("stay out of the way until chosen", () => {
    expect(areTargetsShown(plan)).toBe(false);
    expect(areTargetsShown(planFromSerialized(SAMPLE_PLAN))).toBe(false);
    expect(areTargetsShown(withNeedsAt(60))).toBe(true);
  });

  test("an explicit choice wins", () => {
    const hidden = { ...withNeedsAt(60), settings: { ...plan.settings, showTargets: false } };
    expect(areTargetsShown(hidden)).toBe(false);
  });
});

test("plans saved with the old colours get the new ones, by position", () => {
  expect(resolveCategoryColor("#4f7fdc", 0, "delight")).toBe(getCategoryColorByIndex(1, "delight"));
  expect(resolveCategoryColor("#9b5fc9", 0, "delight")).toBe(getCategoryColorByIndex(11, "delight"));
});
