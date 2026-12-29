import { test, expect } from "@playwright/test";
import { clearAppStorage, goToDashboardWithData } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await clearAppStorage(page);
  await goToDashboardWithData(page);
});

test("income stays on one line however long the spending gets", async ({ page }) => {
  const income = page.getByRole("region", { name: "Income" });
  const before = (await income.boundingBox())!.height;
  for (const entry of ["Hydro 50", "Internet 75", "Phone 60", "Gas 100"]) {
    await page.getByLabel("Add to Needs").fill(entry);
    await page.getByLabel("Add to Needs").press("Enter");
  }
  await expect(page.getByRole("button", { name: /^Edit Gas/ })).toBeVisible();
  expect((await income.boundingBox())!.height).toBe(before);
  expect(before).toBeLessThan(80);

  // Rows pair up side by side
  const rent = (await page.getByRole("button", { name: /^Edit Rent/ }).boundingBox())!;
  const hydro = (await page.getByRole("button", { name: /^Edit Hydro/ }).boundingBox())!;
  expect(Math.abs(rent.y - hydro.y)).toBeLessThan(1);
  expect(hydro.x).toBeGreaterThan(rent.x + rent.width);
});

test("an income source opens for editing and closes again", async ({ page }) => {
  await page.getByRole("button", { name: /^Edit Salary/ }).click();
  const amount = page.getByLabel("Per month");
  await amount.fill("6000");
  await amount.press("Enter");
  await expect(amount).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit Salary: $6,000 a month" })).toBeFocused();
});

test("sections fold, say what's inside, and stay folded after a reload", async ({ page }) => {
  const needs = page.getByRole("region", { name: "Needs" });
  await needs.getByRole("button", { name: "Needs", exact: true }).click();
  await expect(needs.getByRole("button", { name: /^Edit Rent/ })).toHaveCount(0);
  await expect(needs.getByText("Rent", { exact: true })).toBeVisible();

  await page.reload();
  await expect(needs.getByRole("button", { name: "Needs", exact: true })).toHaveAttribute("aria-expanded", "false");

  // Choosing it in the breakdown opens it
  await page.getByRole("list", { name: "Breakdown" }).getByRole("button", { name: /Needs/ }).click();
  await expect(needs.getByRole("button", { name: /^Edit Rent/ })).toBeVisible();

  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(page.getByLabel("Add to Wants")).toHaveCount(0);
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(page.getByLabel("Add to Wants")).toBeVisible();
});
