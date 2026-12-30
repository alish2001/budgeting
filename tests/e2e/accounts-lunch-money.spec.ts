import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

// Needs a site with accounts, and src/backend/__tests__/fake-lunch-money.ts running
test.skip(!process.env.TEST_ACCOUNTS, "This site has no accounts");

const FAKE = "http://localhost:4010";

/** The import asks Lunch Money from the browser, and the server does for a sync. Both get the made-up one. */
async function openSettings(page: Page) {
  await page.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
  await page.route("https://api.lunchmoney.dev/v2/**", async (route) => {
    const url = route.request().url().replace("https://api.lunchmoney.dev/v2", FAKE);
    await route.fulfill({ response: await route.fetch({ url }) });
  });
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });
  await page.goto("/sign-in?new");
  await page.getByLabel("Name").fill("Robin Sample");
  await page.getByLabel("Email").fill(`${randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("a-made-up-password");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("/");
  await page.getByRole("button", { name: /, account$/ }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
}

test("add, replace and remove a Lunch Money key in settings", async ({ page }) => {
  await openSettings(page);
  const section = page.getByRole("region", { name: "Lunch Money" });
  const dialog = page.getByRole("dialog");

  await section.getByRole("button", { name: "Add API key…" }).click();
  await dialog.getByLabel("API key").fill("made-up-key");
  await expect(dialog.getByLabel(/Keep in sync/)).toBeChecked();
  await dialog.getByRole("button", { name: "Connect" }).click();
  await dialog.getByRole("button", { name: "Next: your plan" }).click();
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: /, account$/ }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(section.getByText("Just now")).toBeVisible({ timeout: 15_000 });

  await section.getByRole("button", { name: "Replace key" }).click();
  await section.getByLabel("New API key").fill("not-a-key");
  await section.getByRole("button", { name: "Save key" }).click();
  await expect(section.getByRole("alert")).toContainText("so the old one stays");
  await section.getByLabel("New API key").fill("made-up-key");
  await section.getByRole("button", { name: "Save key" }).click();
  await expect(section.getByLabel("New API key")).toHaveCount(0);
  await expect(section.getByText("Just now")).toBeVisible({ timeout: 15_000 });

  await section.getByRole("button", { name: "Remove key" }).click();
  await section.getByRole("button", { name: "Remove key" }).click();
  await expect(section.getByRole("button", { name: "Add API key…" })).toBeVisible();
  await page.reload();
  await expect(section.getByRole("button", { name: "Add API key…" })).toBeVisible();
});
