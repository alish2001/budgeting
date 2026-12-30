import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

// Needs a site built with a database and ASSISTANT_MODEL=stand-in: see "Accounts" in .github/workflows/tests.yml
test.skip(!process.env.TEST_ACCOUNTS, "This site has no accounts");

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
});

const eye = (page: Page) => page.getByRole("button", { name: "Open the assistant" });

async function signUp(page: Page): Promise<string> {
  const email = `${randomUUID()}@example.com`;
  // Sign-ups are limited per address, and these come faster than people do
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join(".")}` });
  await page.goto("/sign-in?new");
  await page.getByLabel("Name").fill("Robin Sample");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("a-made-up-password");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/state") && response.request().method() === "PUT" && response.ok());
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("/");
  await saved;
  return email;
}

/** What `bun run db assistant` does. */
async function give(email: string) {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`insert into assistant_access (user_id, is_on, can_manage) select id, true, true from auth_users where email = $1`, [email]);
  await client.end();
}

async function say(page: Page, text: string) {
  const field = page.getByLabel("Ask the assistant");
  await field.fill(text);
  await field.press("Enter");
}

test("isn't there until someone switches it on, and then does things on the page", async ({ page, browser }) => {
  const email = await signUp(page);
  await page.goto("/?view=settings");
  await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
  await expect(eye(page)).toBeHidden();
  await expect(page.getByRole("region", { name: "Assistant" })).toBeHidden();
  const refused = await page.evaluate(async () => {
    const { token } = await (await fetch("/api/auth/token")).json();
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const messages = [{ id: "1", role: "user", parts: [{ type: "text", text: "Hello" }] }];
    const asked = await fetch("/api/assistant", { method: "POST", headers, body: JSON.stringify({ messages }) });
    return [asked.status, (await fetch("/api/assistant/people", { headers })).status];
  });
  expect(refused).toEqual([403, 403]);

  await give(email);
  await page.goto("/");
  await eye(page).click();
  const savedPlan = () => page.waitForResponse(response => response.url().endsWith("/api/state") &&
    response.request().method() === "PUT" && response.ok());
  const added = savedPlan();
  await say(page, "Add condo 520k and car 18k to my assets");
  await expect(page.getByText("Condo", { exact: true })).toBeVisible();
  await expect(page.getByText(/Your net worth has them now/)).toBeVisible();
  await added;
  const undone = savedPlan();
  await page.getByRole("button", { name: "Undo all of it" }).click();
  await undone;
  await page.reload();
  await expect(eye(page)).toBeVisible();
  await expect(page.getByText("Condo", { exact: true })).toBeHidden();

  // Whoever manages it can give it to someone else
  const other = await browser.newContext();
  await other.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
  const theirs = await other.newPage();
  const theirEmail = await signUp(theirs);
  await page.goto("/?view=settings");
  const answered = page.waitForResponse((response) => response.url().endsWith("/api/assistant/people") && response.request().method() === "PUT");
  await page.getByRole("switch", { name: theirEmail }).check();
  expect((await answered).ok()).toBe(true);
  await theirs.goto("/");
  await expect(eye(theirs)).toBeVisible();
  await other.close();
});

test("asks before every change in Manual", async ({ page }) => {
  await give(await signUp(page));
  await page.goto("/");
  await eye(page).click();
  await page.getByRole("button", { name: /^Changes/ }).click();
  await page.getByRole("menuitem", { name: /Manual/ }).click();
  await say(page, "Add condo 520k to my assets");
  await expect(page.getByRole("button", { name: "Yes", exact: true })).toBeVisible();
  await expect(page.getByText("Condo", { exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(page.getByText("Condo", { exact: true })).toBeVisible();
});
