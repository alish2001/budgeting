import { test, expect, type Page } from "@playwright/test";
import { clearAppStorage, goToDashboardWithData } from "./helpers";

const SOFA = {
  id: "sofa",
  kind: "purchase",
  label: "Sofa",
  price: 6_000,
  startMonth: "2020-01",
  loan: { downPayment: 0, annualRate: 0, months: 12 },
};

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await clearAppStorage(page);
  await goToDashboardWithData(page);
  await page.evaluate((scenario) => {
    const key = "oversight-current-plan-v3";
    const stored = JSON.parse(localStorage.getItem(key)!);
    stored.currentPlan.scenarios = [scenario];
    stored.currentPlan.settings.currentNetWorth = 10_000;
    localStorage.setItem(key, JSON.stringify(stored));
  }, SOFA);
  await page.goto("/?view=lab");
});

const month = (page: Page) => page.getByRole("region", { name: "Your month" });

async function copyLink(page: Page, { withNetWorth = false } = {}): Promise<string> {
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("What if… Sofa?");
  if (withNetWorth) await dialog.getByLabel(/include my net worth/i).check();
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(dialog.getByRole("button", { name: "Link copied" })).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
}

async function visit(page: Page, url: string) {
  await page.goto("about:blank");
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "What if… Sofa?" })).toBeVisible();
}

test("someone new can look around a simulation, then try it with their numbers", async ({ page }) => {
  const url = await copyLink(page);
  expect(new URL(url).search).toBe("");
  await clearAppStorage(page);
  await visit(page, url);

  await expect(month(page)).toContainText("$2,500");
  // Net worth was left out, and so is everything that depends on it
  await expect(page.getByText(/net worth in/i)).toHaveCount(0);
  await expect(page.getByText(/kept their net worth private/)).toBeVisible();

  // It's theirs to play with, and to put back
  await page.getByRole("checkbox", { name: "Include Sofa" }).uncheck();
  await expect(page.getByText("Nothing is switched on.")).toBeVisible();
  await page.getByRole("button", { name: "Back to what they sent" }).click();
  await expect(month(page)).toContainText("$2,500");
  await page.getByRole("button", { name: /edit sofa/i }).click();
  await page.getByLabel("Price", { exact: true }).fill("12000");
  await expect(month(page)).toContainText("$2,000");

  await page.getByRole("button", { name: "Try my numbers" }).click();
  await expect(page).toHaveURL("/");
  await page.waitForTimeout(500);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("oversight-current-plan-v3")!));
  expect(kept.currentPlan.scenarios).toMatchObject([{ label: "Sofa", price: 12_000 }]);
  expect(kept.currentPlan.incomeItems).toEqual([]);
});

test("net worth goes along only when it's asked for", async ({ page }) => {
  await visit(page, await copyLink(page, { withNetWorth: true }));
  await expect(page.getByText(/net worth in/i)).toBeVisible();
});

test("trying one on your own plan keeps the plan, and can be undone", async ({ page }) => {
  await visit(page, await copyLink(page));
  await page.getByRole("button", { name: "Try it on my plan" }).click();
  await expect(page).toHaveURL(/view=lab$/);
  await expect(page.getByRole("button", { name: /edit sofa/i })).toHaveCount(2);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(page.getByRole("button", { name: /edit sofa/i })).toHaveCount(1);
});

test("from Lab, the whole plan is still one tap away", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Share this simulation" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Share this simulation" })).toBeVisible();
  await dialog.getByRole("radio", { name: "Whole plan" }).click();
  await expect(dialog).toContainText("I spend $2,000 a month.");
});

test("a cut-off simulation link explains itself", async ({ page }) => {
  await page.goto("about:blank");
  await page.goto("/#lab=eJwabc");
  await expect(page.getByRole("heading", { name: /link is incomplete/i })).toBeVisible();
});
