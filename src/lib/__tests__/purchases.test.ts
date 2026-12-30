import { describe, expect, test } from "bun:test";
import { createDefaultPlan } from "@/lib/budget-plan";
import { UNSORTED } from "@/lib/lens";
import { describePurchases } from "@/lib/purchases";
import { EMPTY_SPENDING, NOT_SPENDING, type SpendingLog, type Transaction } from "@/lib/spending";

const plan = createDefaultPlan();
const needs = plan.categories.find(({ name }) => name === "Needs")!;
const savings = plan.categories.find(({ name }) => /sav/i.test(name))!;
plan.categories.push(
  { ...needs, id: "food", name: "Food", parentCategoryId: needs.id },
  { ...needs, id: "groceries", name: "Groceries", parentCategoryId: "food" },
);

let count = 0;
const buy = (label: string, amount: number, rest: Partial<Transaction> = {}): Transaction => ({
  id: `t${++count}`, date: `2026-03-${String((count % 28) + 1).padStart(2, "0")}`, label, amount, ...rest,
});
const describeAll = (transactions: Transaction[], rest: Partial<SpendingLog> = {}) =>
  describePurchases(plan, { ...EMPTY_SPENDING, transactions, ...rest });
const shopOf = (lens: ReturnType<typeof describeAll>, name: string) => lens!.merchants.find((shop) => shop.name === name)!;

describe("describePurchases", () => {
  test("leaves out transfers, pay and savings", () => {
    const lens = describeAll([
      buy("Cafe", 4), buy("Payroll", -2000, { target: NOT_SPENDING }), buy("To savings", 300, { target: savings.id }),
    ]);
    expect(lens!.purchases.map(({ label }) => label)).toEqual(["Cafe"]);
    expect(describeAll([buy("Payroll", -2000, { target: NOT_SPENDING })])).toBeNull();
    expect(describeAll([])).toBeNull();
  });

  test("groups a shop's branches under the name it has most often", () => {
    const lens = describeAll([buy("NOODLE HOUSE #12", 10), buy("Noodle House", 11), buy("Noodle House", 12)]);
    expect(lens!.merchants.map(({ name }) => name)).toEqual(["Noodle House"]);
    expect(lens!.purchases.every(({ merchant }) => merchant === "Noodle House")).toBe(true);
  });

  test("takes the kind from tags, then the plan, then the imported category", () => {
    const tagged = buy("Bluebird", 4, { target: "food", category: "Drinks" });
    const lens = describeAll(
      [tagged, buy("Loblaws", 60, { target: "groceries", category: "Shops" }), buy("Pet Valu", 18, { category: "Pets › Treats" }), buy("Mystery", 9)],
      { tags: { angles: [], own: {}, shops: { bluebird: { name: "Bluebird", path: ["Coffee"], tags: {}, unsure: true } } } },
    );
    expect(shopOf(lens, "Bluebird")).toMatchObject({ path: ["Coffee"], unsure: true });
    expect(shopOf(lens, "Loblaws")).toMatchObject({ path: ["Food", "Groceries"], tags: { plan: "Needs" } });
    expect(shopOf(lens, "Pet Valu").path).toEqual(["Pets", "Treats"]);
    expect(shopOf(lens, "Mystery").path).toEqual([UNSORTED]);
    expect(lens!.angles).toEqual([{ id: "plan", label: "Plan" }]);
  });

  test("puts a new shop with the ones sorted beside it, as a guess", () => {
    const shop = (name: string, path: string[]) => ({ name, path, tags: {}, unsure: false });
    const lens = describeAll(
      [buy("Loblaws", 60, { target: "food" }), buy("Noodle House", 20, { target: "food" }), buy("Green Basket", 30, { target: "food" })],
      { tags: { angles: [], own: {}, shops: { loblaws: shop("Loblaws", ["Eating", "Groceries"]), "noodle house": shop("Noodle House", ["Eating", "Out"]) } } },
    );
    expect(shopOf(lens, "Green Basket")).toMatchObject({ path: ["Eating"], unsure: true });
  });

  test("keeps two shops with one key apart", () => {
    const trip = buy("UBER TRIP", 12);
    const lens = describeAll([buy("UBER TRIP", 30), buy("UBER TRIP", 31), trip], {
      tags: { angles: [], own: { [trip.id]: { shop: "Uber", path: ["Getting around"], unsure: false } }, shops: { "uber trip": { name: "Uber Eats", path: ["Food"], tags: {}, unsure: false } } },
    });
    expect(lens!.merchants.map(({ name, path }) => [name, path[0]])).toEqual([["Uber Eats", "Food"], ["Uber", "Getting around"]]);
  });

  test("marks only the purchases that differ from their shop", () => {
    const odd = buy("Corner Shop", 30, { category: "Gifts" });
    const lens = describeAll([buy("Corner Shop", 5, { category: "Snacks" }), buy("Corner Shop", 6, { category: "Snacks" }), odd]);
    expect(shopOf(lens, "Corner Shop").path).toEqual(["Snacks"]);
    expect(lens!.purchases.filter(({ own }) => own).map(({ amount, own }) => [amount, own!.path])).toEqual([[30, ["Gifts"]]]);
  });
});
