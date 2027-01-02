import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

// Needs a site with accounts, and src/backend/__tests__/fake-plaid.ts running
test.skip(!process.env.TEST_ACCOUNTS, "This site has no accounts");

/** Stands in for Plaid's window, which isn't ours to test: one button connects, one closes it. */
const PLAID_WINDOW = `window.Plaid = { create: ({ token, onSuccess, onExit }) => {
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;inset:0;z-index:99999;background:#fff;display:grid;place-content:center;gap:1rem";
  const add = (label, act) => { const button = document.createElement("button"); button.textContent = label; button.onclick = act; box.append(button); };
  add("Made-up bank: connect", () => onSuccess("public-made-up", { institution: { name: "Maple Test Bank", institution_id: "ins_test" },
    accounts: [{ name: "Everyday Chequing", mask: "1234" }, { name: "Cash Back Visa", mask: "9876" }] }));
  add("Made-up bank: close", () => onExit(null));
  return { open: () => document.body.append(box), destroy: () => box.remove() };
} };`;

async function signUp(page: Page) {
  await page.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
  await page.route("https://cdn.plaid.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: PLAID_WINDOW }));
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });
  await page.goto("/sign-in?new");
  await page.getByLabel("Name").fill("Robin Sample");
  await page.getByLabel("Email").fill(`${randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("a-made-up-password");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("/");
}

async function openSettings(page: Page) {
  await page.getByRole("button", { name: /, account$/ }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
}

/** Last month, as this one may have only just begun. */
async function expectGroceries(page: Page) {
  await page.goto("/?view=overview");
  await page.getByRole("button", { name: "Earlier" }).click();
  await expect(page.getByText("Loblaws").first()).toBeVisible({ timeout: 15_000 });
}

test("connect a bank, look over its accounts, and disconnect it", async ({ page }) => {
  await signUp(page);
  await openSettings(page);
  const banks = page.getByRole("region", { name: "Banks" });
  const dialog = page.getByRole("dialog");

  // Closing Plaid's window leads back to where it was opened from
  await banks.getByRole("button", { name: "Connect…" }).click();
  await dialog.getByRole("button", { name: "Choose your bank" }).click();
  await page.getByRole("button", { name: "Made-up bank: close" }).click();
  await dialog.getByRole("button", { name: "Choose your bank" }).click();
  await page.getByRole("button", { name: "Made-up bank: connect" }).click();

  await expect(dialog.getByRole("heading", { name: "Maple Test Bank" })).toBeVisible();
  await expect(dialog.getByRole("listitem")).toHaveCount(2);

  // Left for later, it waits in Settings and nothing has come in
  await dialog.getByRole("button", { name: "Later" }).click();
  await expect(banks).toContainText("Look over its accounts");
  await banks.getByRole("button", { name: "Look over" }).click();
  await dialog.getByRole("button", { name: "Bring them in" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(banks).toContainText("Synced just now", { timeout: 15_000 });

  await expectGroceries(page);

  // What an account is can be changed later
  await openSettings(page);
  await banks.getByRole("button", { name: "Accounts" }).click();
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await dialog.getByLabel("Everyday Chequing in Oversight").selectOption("Leave out");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await banks.getByRole("button", { name: "Accounts" }).click();
  await expect(dialog.getByLabel("Everyday Chequing in Oversight")).toHaveValue("skip");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await banks.getByRole("button", { name: "Disconnect" }).click();
  await expect(banks).toContainText("What it brought in stays");
  await banks.getByRole("button", { name: "Disconnect" }).click();
  await expect(banks.getByRole("listitem")).toHaveCount(0);
  await expectGroceries(page);
});
