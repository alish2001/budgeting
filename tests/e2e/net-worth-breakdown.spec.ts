import { expect, test, type Page } from "@playwright/test";
import { goToDashboardWithData } from "./helpers";

const ASSETS = [
  { id: "a1", label: "Chequing", kind: "cash", value: 4000 },
  { id: "a2", label: "TFSA", kind: "invested", value: 20000 },
  { id: "a3", label: "Civic", kind: "vehicle", value: 16000 },
];

/** Opens Future with a car loan, a line of credit and whatever assets are given. */
async function openFuture(page: Page, assets: object[] = ASSETS) {
  await page.goto("/");
  await goToDashboardWithData(page);
  await page.evaluate((list) => {
    const key = "oversight-current-plan-v3";
    const stored = JSON.parse(localStorage.getItem(key)!);
    const plan = stored.currentPlan;
    if (list.length > 0) plan.settings.assets = list;
    plan.budgetItems.push(
      { id: "d1", label: "Car loan", amount: 400, categoryId: "cat-needs", sortOrder: 1, debt: { balance: 15000, annualRate: 7 } },
      { id: "d2", label: "Line of credit", amount: 200, categoryId: "cat-needs", sortOrder: 2, debt: { balance: 5000, annualRate: 9 } },
    );
    localStorage.setItem(key, JSON.stringify(stored));
  }, assets);
  await page.goto("/?view=future");
  const today = page.getByRole("region", { name: "Net worth today" });
  await today.scrollIntoViewIfNeeded();
  return today;
}

test("pointing at the bars says what each part is", async ({ page }) => {
  const today = await openFuture(page);
  const header = today.locator("header");
  await expect(header).toContainText("$40,000 owned, $20,000 owed");

  await today.locator("[data-part=a3]").hover();
  await expect(header).toContainText("Civic");
  await expect(header).toContainText("Vehicles · −15% a year");
  await expect(header).toContainText("$16,000");
  await expect(header).toContainText("40% of what you own");

  await today.locator("[data-part=d1]").hover();
  await expect(header).toContainText("Car loan");
  await expect(header).toContainText("75% of what you owe");

  await page.mouse.move(0, 0);
  await expect(header).toContainText("Net worth today");

  // The lists point back at the bars, and either opens the form.
  await today.getByRole("button", { name: /^Edit asset TFSA/ }).hover();
  await expect(today.locator("[data-part=a1]")).toHaveCSS("opacity", "0.3");
  await today.locator("[data-part=d2]").click();
  await expect(page.getByRole("dialog").getByLabel("Name")).toHaveValue("Line of credit");
});

test("a debt can be added from Future, with or without assets", async ({ page }) => {
  const today = await openFuture(page, []);
  await expect(today.getByRole("button", { name: "Add asset" })).toBeVisible();
  await today.getByRole("button", { name: "Add debt" }).click();
  await expect(page.getByRole("dialog").getByLabel("You owe")).toBeVisible();
});

test("a long group folds and unfolds", async ({ page }) => {
  const accounts = Array.from({ length: 9 }, (_, index) => ({
    id: `c${index}`, label: `Account ${index}`, kind: "cash", value: 900 - index * 100,
  }));
  const today = await openFuture(page, accounts);
  const rows = today.getByRole("button", { name: /^Edit asset/ });
  await expect(rows).toHaveCount(4);
  await today.getByRole("button", { name: "5 more $1,500" }).click();
  await expect(rows).toHaveCount(9);
  await today.getByRole("button", { name: "Show fewer" }).click();
  await expect(rows).toHaveCount(4);
});

test.describe("by touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("a tap on the bar names the part without opening it", async ({ page }) => {
    const today = await openFuture(page);
    const header = today.locator("header");
    await today.locator("[data-part=a2]").tap();
    await expect(header).toContainText("TFSA");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await today.getByRole("heading", { name: "You owe" }).tap();
    await expect(header).toContainText("Net worth today");
  });
});
