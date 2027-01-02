import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { goToDashboardWithData } from "./helpers";

// What came before is only kept with an account.
test.skip(!process.env.TEST_ACCOUNTS, "Needs a site built with a database: TEST_ACCOUNTS=1");

test("a car and its loan from the plan get a past in place, and are the same ones in Rewind", async ({ page }) => {
  await page.goto("/");
  await goToDashboardWithData(page);
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join(".")}` });
  await page.goto("/sign-in?new");
  await page.getByLabel("Name").fill("Robin Sample");
  await page.getByLabel("Email").fill(`${randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("a-made-up-password");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("/");

  const dialog = page.getByRole("dialog");
  await page.goto("/?view=future");
  await page.getByRole("button", { name: "Add asset" }).first().click();
  await dialog.getByLabel("Name").fill("Hatch car");
  await dialog.getByLabel("Worth today").fill("9000");
  await dialog.getByRole("button", { name: "Add asset" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Add debt" }).first().click();
  await dialog.getByLabel("Name").fill("Hatch loan");
  await dialog.getByLabel("You owe").fill("4000");
  await dialog.getByLabel("You pay").fill("500");
  await dialog.getByRole("button", { name: "Add debt" }).click();
  await expect(dialog).toBeHidden();

  // The past is added where the car already is, with the loan that's there.
  await page.getByRole("button", { name: /^Edit asset Hatch car/ }).first().click();
  await dialog.getByRole("button", { name: "When you bought it, and its loan" }).click();
  await expect(dialog.getByLabel("Worth today, if you know")).toHaveValue("9000");
  await dialog.getByLabel("What it cost").fill("30000");
  await dialog.getByLabel("When", { exact: true }).fill("2024-06-10");
  await dialog.getByText("I borrowed money for it").click();
  await dialog.getByLabel("Its loan").selectOption({ label: "Hatch loan, already in your debts" });
  await expect(dialog.getByLabel("Amount, 1")).toHaveValue("4000");
  await dialog.getByLabel("You put down").fill("6000");
  await dialog.getByLabel("For how long").fill("5");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /^Edit asset Hatch car/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Edit debt Hatch loan: \$4,000/ })).toHaveCount(1);

  // From the debt it's the same car, and from Rewind too.
  await page.getByRole("button", { name: /^Edit debt Hatch loan/ }).first().click();
  await dialog.getByRole("button", { name: "When it began, and what you’ve paid" }).click();
  await expect(dialog.getByLabel("What it cost")).toHaveValue("30000");
  await page.keyboard.press("Escape");
  await page.goto("/?view=rewind");
  await page.getByRole("button", { name: /^Hatch car \$9,000/ }).click();
  await page.getByRole("button", { name: "Change: Hatch car" }).click();
  await expect(dialog.getByLabel("For how long")).toHaveValue("5 years");
  await page.keyboard.press("Escape");

  // Something new, whose payment goes in the plan in the same go.
  await page.goto("/?view=future");
  await page.getByRole("button", { name: "Add asset" }).first().click();
  await dialog.getByLabel("Name").fill("Camper van");
  await dialog.getByLabel("Worth today").fill("8000");
  await dialog.getByRole("button", { name: "When you bought it, and its loan" }).click();
  await dialog.getByLabel("What it cost").fill("24000");
  await dialog.getByLabel("When", { exact: true }).fill("2026-06-10");
  await dialog.getByText("I borrowed money for it").click();
  await dialog.getByLabel("For how long").fill("48 months");
  await dialog.getByLabel("$500 a month in your plan").selectOption({ label: "Add it to Needs" });
  await dialog.getByRole("button", { name: "Add it" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /^Edit asset Camper van: \$8,000/ })).toHaveCount(1);
  await page.goto("/?view=plan");
  await expect(page.getByRole("region", { name: "Needs" })).toContainText("Camper van loan");
});
