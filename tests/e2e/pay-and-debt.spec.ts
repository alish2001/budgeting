import { expect, test } from "@playwright/test";
import { goToDashboardWithData } from "./helpers";

test.use({ timezoneId: "America/Toronto" });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await goToDashboardWithData(page);
});

test("a salary before tax becomes take-home pay and RRSP savings", async ({ page }) => {
  await page.getByRole("button", { name: "Add a salary before tax" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Province or territory")).toHaveValue("ON");
  await dialog.getByLabel("Salary before tax").fill("180k");
  await dialog.getByRole("button", { name: /^RRSP/ }).click();
  await dialog.getByLabel("You put in").fill("4");
  await dialog.getByLabel("Employer adds").fill("4");
  await expect(dialog.getByLabel("Your pay")).toContainText("$9,787");
  // The take-home typed in earlier is replaced, not counted twice.
  await expect(dialog.getByLabel("In your plan")).toHaveValue("i1");
  await dialog.getByRole("button", { name: "Add to plan" }).click();

  await expect(page.getByLabel("Income", { exact: true })).toContainText("$9,787 take-home + $1,200 RRSP");
  await expect(page.getByRole("button", { name: /^Edit RRSP: \$600/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit RRSP employer match: \$600/ })).toBeVisible();

  // Any line from the salary opens the salary, and it survives a reload.
  await page.waitForTimeout(400);
  await page.reload();
  await page.getByRole("button", { name: /^Edit RRSP: / }).click();
  await expect(dialog.getByLabel("Salary before tax")).toHaveValue("180,000");
  await dialog.getByLabel("Province or territory").selectOption("AB");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByLabel("Income", { exact: true })).not.toContainText("$9,787");
});

test("a debt uses a payment already in the plan and shows up in the future", async ({ page }) => {
  await expect(page.getByRole("region", { name: "Debts" })).toHaveCount(0);
  await page.getByRole("button", { name: "Add debt" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Payment", { exact: true }).selectOption({ label: "Rent ($2,000)" });
  await dialog.getByLabel("You owe").fill("24000");
  await expect(dialog).toContainText("1 year");
  await dialog.getByRole("button", { name: "Add debt" }).click();

  const debts = page.getByRole("region", { name: "Debts" });
  await expect(debts).toContainText("$24,000");
  await expect(page.getByRole("button", { name: /^Edit Rent/ })).toHaveCount(1);

  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("3");
  await page.getByRole("button", { name: /milestones/i }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Debt-free" })).toBeVisible();
  await expect(page.getByText("What you own today")).toBeVisible();
});

test("cards, credit lines and promos are repaid their own way and stay out of Needs", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  const debts = page.getByRole("region", { name: "Debts" });
  const add = page.getByRole("button", { name: "Add debt" });
  const submit = dialog.getByRole("button", { name: "Add debt" });

  await add.click();
  await dialog.getByLabel("Name").fill("AMEX Cobalt");
  await dialog.getByLabel("You owe").fill("762");
  await expect(dialog.getByLabel("Repayment")).toHaveValue("statement");
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(debts).toContainText("Paid in full every statement");

  await add.click();
  await dialog.getByLabel("Name").fill("Student Line of Credit");
  await dialog.getByLabel("You owe").fill("12000");
  await expect(dialog.getByLabel("Repayment")).toHaveValue("interest");
  await dialog.getByLabel("Extra payment").fill("2000");
  await dialog.getByLabel("How often").selectOption("2");
  await expect(dialog).toContainText("1 year");
  await submit.click();
  await expect(dialog).toHaveCount(0);
  // Its payment is worked out, so its row opens the form.
  await page.getByRole("button", { name: "Edit Student Line of Credit: $1,000 a month" }).click();
  await expect(dialog.getByLabel("How often")).toHaveValue("2");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await add.click();
  await dialog.getByLabel("Name").fill("Promo balance");
  await dialog.getByLabel("You owe").fill("3000");
  await dialog.getByLabel("Repayment").selectOption("once");
  await expect(dialog).toContainText("Setting aside $1,000 a month would cover it.");
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(debts).toContainText("All at once in");

  await expect(page.getByRole("button", { name: /^Edit (AMEX|Promo)/ })).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(debts.getByRole("button", { name: /^Edit debt/ })).toHaveCount(3);
  await page.keyboard.press("3");
  await page.getByRole("button", { name: /milestones/i }).click();
  await expect(page.getByText("Besides cards you pay in full")).toBeVisible();
});

test("take-home typed in earlier can be switched to before tax from its row", async ({ page }) => {
  await page.getByRole("button", { name: /^Edit Salary/ }).click();
  await page.getByRole("button", { name: "Enter before tax instead" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Salary before tax").fill("85000");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: /^Edit Salary/ })).toHaveCount(1);
  await expect(page.getByLabel("Income", { exact: true })).toContainText("Take-home from $85,000 a year");
});
