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

test("start over, keep the key, and import again with it", async ({ page, browser }) => {
  await openSettings(page);
  const settings = page.getByRole("region", { name: "Lunch Money" });
  const dialog = page.getByRole("dialog");
  const openSettingsAgain = async () => {
    await page.getByRole("button", { name: /, account$/ }).click();
    await page.getByRole("menuitem", { name: "Settings" }).click();
  };
  const finishImport = async () => {
    await dialog.getByRole("button", { name: "Next: your plan" }).click();
    await dialog.getByRole("button", { name: "Import", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  await settings.getByRole("button", { name: "Add API key…" }).click();
  await dialog.getByLabel("API key").fill("made-up-key");
  await dialog.getByRole("button", { name: "Connect" }).click();
  await finishImport();
  await openSettingsAgain();
  await expect(settings.getByText("Just now")).toBeVisible({ timeout: 15_000 });

  // Another device, which has all of it, and isn't open meanwhile.
  const other = await browser.newContext({ storageState: await page.context().storageState() });

  await page.getByRole("button", { name: "Start over…" }).click();
  await expect(dialog.getByRole("list", { name: "What goes" })).toContainText("360 transactions");
  await expect(dialog.getByLabel(/Keep my Lunch Money key/)).toBeChecked();
  await dialog.getByRole("button", { name: "Erase everything" }).click();
  await expect(page.getByRole("button", { name: "Try a sample plan" })).toBeVisible({ timeout: 15_000 });

  const away = await other.newPage();
  await away.goto("/");
  await expect(away.getByRole("button", { name: "Try a sample plan" })).toBeVisible({ timeout: 15_000 });
  await away.waitForTimeout(2500);
  await other.close();

  await page.reload();
  await expect(page.getByRole("button", { name: "Try a sample plan" })).toBeVisible();
  await openSettingsAgain();
  await expect(settings).toContainText("nothing syncs until you import again");
  await settings.getByRole("button", { name: "Import…" }).click();
  await expect(dialog).toContainText("Using your saved key");
  await dialog.getByRole("button", { name: "Connect" }).click();
  await finishImport();
  await expect(page.getByRole("button", { name: /^Edit Groceries/ })).toBeVisible();
  await openSettingsAgain();
  await expect(settings.getByText("Just now")).toBeVisible({ timeout: 15_000 });
});

test("a rejected one-time import never announces success", async ({ page }) => {
  await openSettings(page);
  await page.route("**/api/lunch-money/import", route => route.fulfill({ status: 422, json: { problem: "failed" } }));
  await page.getByRole("button", { name: "Add API key…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("API key").fill("made-up-key");
  await dialog.getByLabel(/Keep in sync/).uncheck();
  await dialog.getByRole("button", { name: "Connect" }).click();
  await dialog.getByRole("button", { name: "Next: your plan" }).click();
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByText(/^Imported .*transactions/)).toHaveCount(0);
  await expect(page.getByText(/Couldn’t confirm the transaction import/)).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/^Imported .*transactions/)).toHaveCount(0);
});

test("purchase history bypasses state saves and reloads one month at a time", async ({ page }) => {
  const writes: number[] = [];
  const reads: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname !== "/api/state") return;
    if (request.method() === "PUT") {
      const body = request.postDataJSON();
      writes.push(body.patch?.upserts?.length ?? body.spending?.transactions?.length ?? 0);
    } else reads.push(url.searchParams.get("scope") ?? "");
  });
  await openSettings(page);
  await page.getByRole("button", { name: "Add API key…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("API key").fill("made-up-key");
  await dialog.getByRole("button", { name: "Connect" }).click();
  await dialog.getByRole("button", { name: "Next: your plan" }).click();
  const completed = page.waitForResponse(r => r.url().endsWith("/api/lunch-money/sync"));
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  expect((await (await completed).json()).counts.added).toBe(360);
  await expect.poll(() => reads.length).toBeGreaterThan(1);
  expect(writes.length).toBeGreaterThan(0);
  expect(writes.every(count => count === 0)).toBe(true);
  expect(reads.every(scope => /^\d{4}-\d\d$/.test(scope))).toBe(true);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key =>
    /^oversight-(spending|current-plan|saved-plans|synced|app-meta)/.test(key)))).toEqual([]);
});
