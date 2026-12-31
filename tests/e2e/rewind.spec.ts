import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const hasAccounts = Boolean(process.env.TEST_ACCOUNTS);

/** With accounts it's a new person's, and without them the made-up one's in the page. */
async function open(page: Page) {
  if (hasAccounts) {
    await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join(".")}` });
    await page.goto("/sign-in?new");
    await page.getByLabel("Name").fill("Robin Sample");
    await page.getByLabel("Email").fill(`${randomUUID()}@example.com`);
    await page.getByLabel("Password", { exact: true }).fill("a-made-up-password");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL("/");
  }
  await page.goto("/rewind");
  await page.getByRole("button", { name: "Add to the past" }).click({ timeout: 40_000 });
}

test("a car loan with lump sums, paid off early, comes back to be changed and removed", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await open(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("What is it?").last().fill("Weekend coupe");
  await dialog.getByLabel("What it cost").fill("90000");
  await dialog.getByLabel("When", { exact: true }).fill("2023-03-15");
  await dialog.getByText("I borrowed money for it").click();
  await dialog.getByLabel("You put down").fill("20000");
  await dialog.getByLabel("Interest a year").fill("6.99");
  await dialog.getByLabel("For how long").fill("4");
  await dialog.getByRole("button", { name: "Lump sum" }).click();
  await dialog.getByLabel("When, 1").fill("2023-09-01");
  await dialog.getByRole("button", { name: "Add it" }).click();
  await expect(dialog.getByText("has no amount yet")).toBeVisible();
  await dialog.getByLabel("Amount, 1").fill("10000");
  await dialog.getByRole("button", { name: "Paid it off" }).click();
  await dialog.getByLabel("When, 2").fill("2024-09-20");
  await expect(dialog.getByText("Paid off in September 2024, 30 months early.")).toBeAttached();
  await dialog.getByRole("button", { name: "Add it" }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("slider", { name: "Date" }).press("End");
  await page.getByRole("button", { name: /^Weekend coupe \$/ }).click();
  await page.getByRole("button", { name: "Change: Weekend coupe" }).click();
  await expect(dialog.getByLabel("For how long")).toHaveValue("4 years");
  await expect(dialog.getByLabel("Amount, 1")).toHaveValue("10000");
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await dialog.getByRole("button", { name: "Yes, remove it" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /^Weekend coupe/ })).toHaveCount(0);
});

test("shares bought and sold, and replaying them asks for nothing", async ({ page }) => {
  await open(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "Stocks" }).click();
  await dialog.getByLabel("Ticker").fill("zzq");
  await dialog.getByLabel("Held in").fill("Old broker");
  await dialog.getByLabel("Prices in").selectOption("CAD");
  await dialog.getByLabel("When, 1").fill("2021-02-01");
  await dialog.getByLabel("How many, 1").fill("10");
  await dialog.getByLabel("Price each, 1").fill("80");
  await dialog.getByRole("button", { name: "Sold some" }).click();
  await dialog.getByLabel("When, 2").fill("2023-02-01");
  await dialog.getByLabel("How many, 2").fill("12");
  await dialog.getByLabel("Price each, 2").fill("100");
  await dialog.getByRole("button", { name: "Add it" }).click();
  await expect(dialog.getByText("That sells more ZZQ than you had on February 1, 2023.")).toBeVisible();
  await dialog.getByLabel("How many, 2").fill("4");
  await dialog.getByLabel("Price today, if you know").fill("110");
  await dialog.getByRole("button", { name: "Add it" }).click();
  await expect(dialog).toBeHidden();

  const asked: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/money")) asked.push(request.url()); });
  const date = page.getByRole("slider", { name: "Date" });
  await date.press("Home");
  await page.getByRole("button", { name: "Replay" }).click();
  await expect(page.getByRole("button", { name: "Replay" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /^ZZQ/ })).toContainText("6 shares at 110 CAD");
  expect(asked).toEqual([]);
});
