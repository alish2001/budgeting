import { expect, test } from "bun:test";
import { createCategory, createDefaultPlan } from "@/lib/budget-plan";
import { growBranches, listEntries } from "@/lib/overview";
import { countMonths, summarizeSpan, TRANSFER, type SpendingLog } from "@/lib/spending";
import type { BudgetPlan } from "@/types/budget";

const base = createDefaultPlan();
const needs = base.categories[0];
const housing = { ...createCategory(base, "Housing", { parentCategoryId: needs.id }), id: "housing" };
const item = (id: string, label: string, amount: number, categoryId: string) =>
  ({ id, label, amount, categoryId, sortOrder: 0 }) as BudgetPlan["budgetItems"][number];
const plan: BudgetPlan = {
  ...base,
  categories: [...base.categories, housing],
  budgetItems: [item("rent", "Rent", 1000, "housing"), item("food", "Groceries", 300, needs.id)],
};
const log: SpendingLog = {
  rules: {},
  names: {},
  transactions: [
    { id: "a", date: "2026-11-01", label: "Landlord", amount: 1000, target: "rent" },
    { id: "b", date: "2026-12-01", label: "Landlord", amount: 1000, target: "rent" },
    { id: "c", date: "2026-12-03", label: "Shop", amount: 45.1, target: "food" },
    { id: "d", date: "2026-12-04", label: "Plumber", amount: 80, target: "housing" },
    { id: "e", date: "2026-12-05", label: "Mystery", amount: 9 },
    { id: "f", date: "2026-12-05", label: "Card", amount: 500, target: TRANSFER },
    { id: "g", date: "2026-12-06", label: "Pay", amount: -2000, target: "skip" },
  ],
};

test("a span plans for as long as it is", () => {
  expect(countMonths({ since: "2026-02-01", until: "2026-02-28" })).toBe(1);
  expect(countMonths({ since: "2026-11-16", until: "2027-01-31" })).toBe(2.5);
  const summary = summarizeSpan(plan, log, { since: "2026-11-01", until: "2026-12-31" });
  expect(summary.planned).toBe(2600);
  expect(summary.spent).toBe(2134.1);
  expect(summary.byDay).toHaveLength(62);
  expect(summary.byDay[1]).toBe(1000);
  expect(summary.byDay.at(-1)).toBe(2134.1);
});

test("entries are newest first and say where they went", () => {
  const summary = summarizeSpan(plan, log, { since: "2026-12-01", until: "2026-12-31" });
  const entries = listEntries(plan, log, summary);
  expect(entries.map(({ transaction, kind }) => `${transaction.id} ${kind}`)).toEqual([
    "g in", "f transfer", "e unsorted", "d spending", "c spending", "b spending",
  ]);
  expect(entries.at(-1)).toMatchObject({ path: [needs.name, "Housing", "Rent"], colorOf: needs.id });
});

test("branches nest like the plan and add up at every level", () => {
  const summary = summarizeSpan(plan, log, { since: "2026-12-01", until: "2026-12-31" });
  const [top, ...others] = growBranches(plan, log, summary, listEntries(plan, log, summary));
  expect(others).toEqual([]);
  expect(top).toMatchObject({ label: needs.name, planned: 1300, actual: 1125.1, entries: [] });
  expect(top.branches.map(({ label, actual }) => [label, actual])).toEqual([["Housing", 1080], ["Groceries", 45.1]]);
  expect(top.branches[0].branches.map(({ label, actual }) => [label, actual])).toEqual([["Rent", 1000], ["Other housing", 80]]);
});
