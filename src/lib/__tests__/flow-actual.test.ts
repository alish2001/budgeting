import { expect, test } from "bun:test";
import { createDefaultPlan } from "@/lib/budget-plan";
import { readRange } from "@/lib/date-range";
import { buildLensTree, cutLens, keepHues } from "@/lib/lens";
import { layoutLensFlow } from "@/lib/lens-layout";
import { getMoneyIn } from "@/lib/money-in";
import { summarizePlan } from "@/lib/plan-summary";
import { describePlanned } from "@/lib/plan-lens";
import { NOT_SPENDING, type SpendingLog } from "@/lib/spending";
import type { BudgetPlan } from "@/types/budget";

const base = createDefaultPlan();
const [needs, wants] = base.categories;
const savings = base.categories.find(({ name }) => name === "Savings")!;
const item = (id: string, categoryId: string, label: string, amount: number) => ({ id, categoryId, label, amount, sortOrder: 0 });
const plan: BudgetPlan = {
  ...base,
  budgetItems: [item("rent", needs.id, "Rent", 1000), item("a", wants.id, "Other", 40), item("b", wants.id, "Other", 60), item("fund", savings.id, "Index fund", 500)],
};
const row = (date: string, label: string, amount: number, target?: string) => ({ id: `${date}${label}`, date, label, amount, target });

test("pay came in and savings were saved, on these days only", () => {
  const log: SpendingLog = {
    transactions: [
      row("2026-12-15", "Acme Payroll", -2000, NOT_SPENDING),
      row("2026-11-15", "Acme Payroll", -2000, NOT_SPENDING),
      row("2026-12-16", "Payment - thank you", -300, NOT_SPENDING),
      row("2026-12-17", "Left out by hand", 70, NOT_SPENDING),
      row("2026-12-18", "Broker", 450, "fund"),
      row("2026-12-19", "Rent", 1000, "rent"),
      row("2026-12-20", "Between accounts", -900, "transfer"),
    ],
    rules: {},
    names: {},
  };
  expect(getMoneyIn(plan, log, readRange("2026-12")!)).toEqual({ income: 2000, saving: 450 });
});

test("the plan as a lens comes to what the plan says it spends", () => {
  const tree = buildLensTree(describePlanned(plan, 12));
  expect(tree.total).toBe(summarizePlan(plan, "year").spending);
  expect(tree.children.map(({ label }) => label)).toEqual([needs.name, wants.name]);
  // Two lines with the same name are one
  expect(tree.children[1].children.map(({ label, total }) => [label, total])).toEqual([["Other", 1200]]);
});

const lensOf = (...parts: [string, number][]) => ({
  angles: [],
  merchants: [],
  purchases: parts.map(([kind, amount]) => ({ date: "2026-12-01", label: kind, merchant: `${kind} shop`, amount, own: { path: [kind] } })),
});

test("a kind keeps its colour when the order changes", () => {
  const hueOf = (tree: ReturnType<typeof keepHues>) => Object.fromEntries(tree.children.map(({ label, hue }) => [label, hue]));
  const before = hueOf(keepHues(buildLensTree(lensOf(["Hue food", 50], ["Hue home", 40]))));
  const after = hueOf(keepHues(buildLensTree(lensOf(["Hue trips", 90], ["Hue home", 40], ["Hue food", 5]))));
  expect(after).toMatchObject(before);
  expect(new Set(Object.values(after)).size).toBe(3);
});

test("streams end in what wasn't spent, to the same scale", () => {
  const root = buildLensTree(lensOf(["Food", 60], ["Home", 20]));
  const { parts } = layoutLensFlow(cutLens(root, 1), {
    width: 600, moneyHeight: 400, labelColumn: 100, slot: 10, maxParts: 5, unfolded: new Set(),
    unspent: [{ id: "leftover", label: "Left over", total: 20, tint: "grey" }],
  });
  const heightOf = (id: string) => parts.find((part) => part.id === id)!.height;
  expect(heightOf("all")).toBeCloseTo(400);
  expect(heightOf("leftover")).toBeCloseTo(80);
  expect(parts.filter(({ tint }) => tint).map(({ id }) => id)).toEqual(["leftover"]);
});
