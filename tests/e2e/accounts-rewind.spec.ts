import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

// Only an account has a sign-in to wait for.
test.skip(!process.env.TEST_ACCOUNTS, "Needs a site built with a database: TEST_ACCOUNTS=1");

test("there is something to see while the server wakes up, and Overview always leads here", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join(".")}` });
  await page.goto("/sign-in?new");
  await page.getByLabel("Name").fill("Robin Sample");
  await page.getByLabel("Email").fill(`${randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("a-made-up-password");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("/");
  await page.goto("/rewind");
  await page.getByRole("button", { name: "Add to the past" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("What is it?").last().fill("Cabin");
  await dialog.getByLabel("What it cost").fill("50000");
  await dialog.getByLabel("When", { exact: true }).fill("2024-03-15");
  await dialog.getByRole("button", { name: "Add it" }).click();
  await expect(dialog).toBeHidden();

  let wake = () => {};
  const asleep = new Promise<void>((resolve) => { wake = resolve; });
  await page.route("**/api/auth/token", async (route) => {
    await asleep;
    await route.continue();
  });
  await page.reload();
  await expect(page.getByText("Opening your net worth history")).toBeVisible();
  wake();
  await expect(page.getByRole("button", { name: "Replay" })).toBeVisible();

  await page.goto("/?view=overview");
  await expect(page.getByRole("radio", { name: /^Spent/ })).toBeChecked();
  await page.getByRole("button", { name: "Rewind" }).click();
  await expect(page.getByRole("button", { name: "Replay" })).toBeVisible();
});
