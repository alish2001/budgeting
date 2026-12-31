import { expect, test, type Page } from "@playwright/test";
import { goToDashboardWithData } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await goToDashboardWithData(page);
});

async function addAsset(page: Page, name: string, value: string) {
  await page.getByRole("button", { name: "Add asset" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Worth today").fill(value);
  await dialog.getByRole("button", { name: "Add asset" }).click();
  await expect(dialog).toHaveCount(0);
}

test("assets and debts add up to a net worth that survives a reload", async ({ page }) => {
  await expect(page.getByRole("region", { name: "Assets" })).toHaveCount(0);
  await addAsset(page, "Emergency savings", "12k");
  await addAsset(page, "Condo", "500000");
  const assets = page.getByRole("region", { name: "Assets" });
  await expect(assets.getByRole("button", { name: /^Edit asset Condo: \$500,000\. Property · \+3\.1% a year/ })).toBeVisible();

  await page.getByRole("button", { name: "Add debt" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Mortgage");
  await dialog.getByLabel("You owe").fill("400000");
  await dialog.getByLabel("Interest").fill("5");
  await dialog.getByLabel("You pay").fill("2300");
  await dialog.getByRole("button", { name: "Add debt" }).click();
  await expect(dialog).toHaveCount(0);

  await page.waitForTimeout(400);
  await page.reload();
  await assets.getByRole("button", { name: /^Net worth after debts/ }).click();
  const today = page.getByRole("region", { name: "Net worth today" });
  await expect(today).toContainText("$512,000 owned, $400,000 owed");
  await expect(today.getByRole("button", { name: /^Edit asset Condo: \$500,000/ })).toBeVisible();
  await expect(today.getByRole("button", { name: /^Edit debt Mortgage: \$400,000/ })).toBeVisible();
  await expect(today.locator("header")).toContainText("$112,000");
});

test("listing an asset takes it out of the net worth typed in earlier", async ({ page }) => {
  await page.keyboard.press("4");
  await page.getByLabel("Net worth today").fill("40000");
  await page.getByLabel("Net worth today").press("Enter");
  await page.getByRole("button", { name: /milestones/i }).click();
  // All of it could be cash, so the emergency fund is there.
  await expect(page.getByRole("listitem").filter({ hasText: "3 months of expenses" })).toContainText("You’re there");

  await page.getByRole("button", { name: "Add asset" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("RRSP");
  await expect(dialog.getByLabel("Type")).toHaveValue("retirement");
  await dialog.getByLabel("Worth today").fill("50000");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await dialog.getByLabel("Worth today").fill("40000");
  await expect(dialog.getByLabel("Already part of the $40,000 you entered")).toBeChecked();
  await dialog.getByRole("button", { name: "Add asset" }).click();

  const today = page.getByRole("region", { name: "Net worth today" });
  await expect(today.getByRole("button", { name: /^Edit asset RRSP: \$40,000/ })).toBeVisible();
  await expect(today).not.toContainText("Not listed yet");
  // Money locked in an RRSP isn't an emergency fund.
  await expect(page.getByRole("listitem").filter({ hasText: "3 months of expenses" })).not.toContainText("You’re there");
});

test("an asset can be changed, removed and brought back", async ({ page }) => {
  await addAsset(page, "Old car", "8000");
  const assets = page.getByRole("region", { name: "Assets" });
  await assets.getByRole("button", { name: /^Edit asset Old car/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Loses value").fill("-10");
  await dialog.getByRole("button", { name: "Save" }).click();
  await assets.getByRole("button", { name: /^Edit asset Old car.*−10% a year/ }).click();
  await dialog.getByRole("button", { name: "Remove" }).click();
  await expect(assets).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).last().click();
  await expect(assets).toContainText("Old car");
});

test("Lab pays from cash, and never from an RRSP", async ({ page }) => {
  await addAsset(page, "RRSP", "90000");
  const lab = async () => {
    await page.keyboard.press("5");
    await page.getByRole("button", { name: "Simulate it" }).click();
    const flow = page.getByRole("dialog");
    await page.keyboard.type("Boat trip");
    await page.keyboard.press("Enter");
    await page.keyboard.type("20000");
    await page.keyboard.press("Enter");
    await flow.getByRole("button", { name: /^pay in full/i }).click();
    return flow;
  };
  const flow = await lab();
  // One month of the $3,000 left over, and none of the RRSP.
  await expect(flow).toContainText("You’d have about $3,000 by then");
  await flow.getByRole("button", { name: "See what happens" }).click();
  await flow.getByRole("button", { name: "Save to Lab" }).click();
  await expect(flow).toHaveCount(0);
  await expect(page.getByText(/\$17,000 more than you’d have by/).first()).toBeVisible();

  await page.keyboard.press("2");
  await addAsset(page, "Savings account", "40000");
  await page.keyboard.press("5");
  await expect(page.getByText(/more than you’d have by/)).toHaveCount(0);
  await page.getByTestId("opportunity-cost").locator("summary").click();
  await expect(page.getByTestId("opportunity-cost")).toContainText("where it is now");
  await page.getByRole("button", { name: "What you own today $130,000" }).click();
  await expect(page.getByRole("region", { name: "Net worth today" }).getByRole("button", { name: /^Edit asset Savings account: \$40,000/ })).toBeVisible();
});

test("clearing the plan keeps assets", async ({ page }) => {
  await addAsset(page, "TFSA", "15000");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("clear");
  await page.getByRole("option", { name: /clear/i }).first().click();
  await expect(page.getByText("Saved plans, transactions, assets and net worth settings are kept")).toBeVisible();
  await page.getByRole("button", { name: /^clear/i }).last().click();
  await expect(page.getByRole("button", { name: /^Edit Rent/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Assets" })).toContainText("TFSA");
});
