import { describe, expect, test } from "bun:test";
import { createDefaultPlan } from "@/lib/budget-plan";
import { rebase, type Rebased } from "@/lib/rebase";
import type { BudgetLineItem } from "@/types/budget";

const item = (id: string, amount: number): BudgetLineItem => ({ id, label: id, amount, categoryId: null, sortOrder: 0 });
const base: Rebased = {
  plan: { ...createDefaultPlan(), budgetItems: [item("rent", 1500), item("food", 400)], settings: { ...createDefaultPlan().settings, assets: [{ id: "bank", label: "Bank", kind: "cash", value: 100 }] } },
  savedBudgets: [],
  spending: { transactions: ["a", "b", "c"].map((id) => ({ id, date: "2026-12-01", label: id, amount: 5 })), rules: { shop: "food" }, names: {} },
};
const withItems = (state: Rebased, budgetItems: BudgetLineItem[]): Rebased => ({ ...state, plan: { ...state.plan, budgetItems } });
const amounts = (state: Rebased | null) => state && Object.fromEntries(state.plan.budgetItems.map(({ id, amount }) => [id, amount]));

describe("changes here on top of changes elsewhere", () => {
  test("different parts of a plan both stand", () => {
    const mine = withItems(base, [item("rent", 1600), item("food", 400), item("gym", 50)]);
    const theirs = withItems(base, [item("rent", 1500), item("food", 450), item("pets", 20)]);
    expect(amounts(rebase(base, mine, theirs))).toEqual({ rent: 1600, food: 450, pets: 20, gym: 50 });
  });

  test("a balance that moved meanwhile isn't undone by an edit elsewhere in the plan", () => {
    const theirs = { ...base, plan: { ...base.plan, settings: { ...base.plan.settings, assets: [{ ...base.plan.settings.assets![0], value: 250 }] } } };
    const next = rebase(base, withItems(base, [item("rent", 1)]), theirs);
    expect(next?.plan.settings.assets?.[0].value).toBe(250);
    expect(amounts(next)).toEqual({ rent: 1 });
  });

  test("the same amount changed twice is for the person to settle", () => {
    const [mine, theirs] = [1600, 1700].map((amount) => withItems(base, [item("rent", amount), item("food", 400)]));
    expect(rebase(base, mine, theirs)).toBeNull();
    expect(rebase(base, mine, withItems(base, [item("food", 400)]))).toBeNull();
    expect(amounts(rebase(base, mine, mine))).toEqual({ rent: 1600, food: 400 });
  });

  test("purchases: deleted there, added there, sorted and removed here", () => {
    const [a, b, c] = base.spending.transactions;
    const d = { id: "d", date: "2026-12-02", label: "d", amount: 9 };
    const mine = { ...base, spending: { ...base.spending, transactions: [a, { ...b, target: "food" }], rules: { shop: "food", cafe: "food" } } };
    const theirs = { ...base, spending: { ...base.spending, transactions: [b, c, d] } };
    expect(rebase(base, mine, theirs)?.spending).toEqual({ transactions: [{ ...b, target: "food" }, d], rules: { shop: "food", cafe: "food" }, names: {} });
  });
});
