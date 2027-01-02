import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

// Needs a site built with a database: see "Accounts" in .github/workflows/tests.yml
test.skip(!process.env.TEST_ACCOUNTS, "This site has no accounts");

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
});

const names = (page: Page) => page.evaluate(async () => (await document.modelContext?.getTools())?.map(({ name }) => name) ?? []);
const call = (page: Page, name: string, input: object = {}) =>
  page.evaluate(async ([wanted, given]) => {
    const context = document.modelContext!;
    const tool = (await context.getTools()).find((candidate) => candidate.name === wanted)!;
    return JSON.parse(await context.executeTool(tool, given as object)) as Record<string, unknown>;
  }, [name, input] as const);

// With our assistant the database does the work, without it the page does
for (const hasAssistant of [false, true]) test(`someone's own agent works on the purchases in their account, ${hasAssistant ? "with" : "without"} our assistant`, async ({ page }) => {
  const email = `${randomUUID()}@example.com`;
  await page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join(".")}` });
  await page.goto("/sign-in?new");
  await page.getByLabel("Name").fill("Robin Sample");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("a-made-up-password");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/state") && response.request().method() === "PUT" && response.ok());
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("/");
  await saved;
  if (hasAssistant) {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    await client.query("insert into assistant_access (user_id, is_on) select id, true from auth_users where email = $1", [email]);
    await client.end();
  }

  // From long ago, so they're in the account and not on the page
  await page.evaluate(async () => {
    const { token } = await (await fetch("/api/auth/token")).json();
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const { revision } = await (await fetch("/api/state", { headers })).json();
    const upserts = [1, 2].map((id) => ({ id: `coffee-${id}`, date: `2025-03-0${id}`, label: "Corner Coffee", amount: 5 }));
    await fetch("/api/state", { method: "PUT", headers, body: JSON.stringify({ revision, scoped: true, patch: { upserts, deletes: [] } }) });
  });

  await page.goto("/?view=settings");
  await page.getByRole("radiogroup", { name: "Your own agent" }).getByRole("radio", { name: "Change" }).click();
  await page.goto("/");
  await expect.poll(() => names(page)).toContain("organize_purchases");

  expect((await call(page, "look_at_money")).screen).toContain("Purchases: 2 from 2025-03-01");
  const found = await call(page, "query_purchases", { queries: [{ group: "shop" }] });
  expect(JSON.stringify(found.answers)).toContain("Corner Coffee | 10 | 2");

  const sorted = call(page, "organize_purchases", { groups: [{ shops: ["Corner Coffee"], to: "Wants" }] });
  const card = page.getByRole("group", { name: "Sort 2 purchases into Wants?" });
  await expect(card).toBeVisible();
  expect(JSON.stringify(await page.evaluate(async () => {
    const { token } = await (await fetch("/api/auth/token")).json();
    return (await (await fetch("/api/state", { headers: { authorization: `Bearer ${token}` } })).json()).spending.transactions;
  }))).not.toContain('"target"');
  await card.getByRole("button", { name: "Yes" }).click();
  expect(await sorted).toMatchObject({ did: "Sorted 2 purchases into Wants", purchasesStillWaiting: 0 });
});
