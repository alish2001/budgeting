import { describe, expect, test } from "bun:test";
import { createDefaultPlan, planFromSerializedV4, serializePlan } from "@/lib/budget-plan";
import { normalizePlan, normalizeSerializedBudget } from "@/lib/budget-normalize";
import { getCategoryIcon, guessCategoryIcon } from "@/lib/category-icons";
import type { BudgetPlan } from "@/types/budget";

describe("guessing an icon", () => {
  test.each([
    ["Needs", "essentials"], ["Wants", "wants"], ["Savings", "savings"], ["Housing", "home"],
    ["Rent", "home"], ["Car payment", "car"], ["Car insurance", "car"], ["Home insurance", "home"],
    ["Insurance", "insurance"], ["Gas", "fuel"], ["Natural gas", "heating"], ["Health care", "health"],
    ["Personal care", "care"], ["Pet care", "pets"], ["Childcare", "kids"], ["Student loan", "education"],
    ["Eating out", "dining"], ["Going out", "drinks"], ["Transportation", "transit"], ["TFSA", "savings"],
    ["RRSP", "retirement"], ["Emergency fund", "emergency"], ["Books & courses", "books"],
    ["My gym", "fitness"], ["Fund", "misc"], ["Scarves", "misc"], ["Parent", "misc"], ["", "misc"],
  ])("%s", (name, icon) => {
    expect(guessCategoryIcon(name)).toBe(icon as ReturnType<typeof guessCategoryIcon>);
  });

  test("a picked icon wins, and an unknown one falls back to the name", () => {
    expect(getCategoryIcon({ name: "Rent", icon: "star" })).toBe("star");
    expect(getCategoryIcon({ name: "Rent", icon: "toString" })).toBe("home");
  });
});

describe("keeping what was picked", () => {
  const plan = (): BudgetPlan => {
    const base = createDefaultPlan();
    base.categories[1] = { ...base.categories[1], icon: "music", colorToken: "#6f9e2e" };
    base.categories.push({
      ...base.categories[0], id: "child", name: "Pets", parentCategoryId: base.categories[0].id,
      sortOrder: 0, colorToken: "#c158c9",
    });
    return base;
  };
  const looks = (value: BudgetPlan) =>
    Object.fromEntries(value.categories.map(({ name, icon, colorToken }) => [name, [icon, colorToken]]));

  test("through a link and a saved plan", () => {
    const shared = normalizeSerializedBudget(JSON.parse(JSON.stringify(serializePlan(plan()))))!;
    expect(looks(planFromSerializedV4(shared))).toEqual(looks(plan()));
  });

  test("through storage and backups", () => {
    expect(looks(normalizePlan(JSON.parse(JSON.stringify(plan())))!)).toEqual(looks(plan()));
  });

  test("links leave out what the name and position give anyway", () => {
    for (const category of serializePlan(createDefaultPlan()).categories) {
      expect(category).not.toHaveProperty("icon");
      expect(category).not.toHaveProperty("color");
    }
  });

  test("drops anything that isn't a known icon or a plain color", () => {
    const [category] = normalizeSerializedBudget({
      version: 4, income: [],
      categories: [{ name: "Rent", targetPercentage: 0, items: [], icon: "nope", color: "url(x)" }],
    })!.categories;
    expect(category).not.toHaveProperty("icon");
    expect(category).not.toHaveProperty("color");
  });
});
