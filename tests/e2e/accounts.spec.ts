import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

// Needs a site built with a database: see "Accounts" in .github/workflows/tests.yml
test.skip(!process.env.TEST_ACCOUNTS, "This site has no accounts");

const PASSWORD = "a-made-up-password";
const newEmail = () => `${randomUUID()}@example.com`;

async function addItem(page: Page, text: string) {
  const entry = page.getByLabel("Add to Needs");
  await entry.fill(text);
  await entry.press("Enter");
}

/** Sign-ins are limited per address, and these come faster than people do. */
const moveElsewhere = (page: Page) =>
  page.setExtraHTTPHeaders({ "x-forwarded-for": `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250)).join(".")}` });

async function signUp(page: Page, email: string, name = "Robin Sample") {
  await moveElsewhere(page);
  await page.goto("/sign-in?new");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("/");
}

async function signIn(page: Page, email: string, password = PASSWORD) {
  await moveElsewhere(page);
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

const account = (page: Page) => page.getByRole("button", { name: /, account$/ });

async function signOut(page: Page) {
  await account(page).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
}

const stored = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("oversight-")).sort());

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
});

test("works without an account, and a new account takes the plan along", async ({ page, browser }) => {
  const email = newEmail();
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  await addItem(page, "Pottery 85");
  await expect(page.getByText("Pottery").first()).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Your plan");

  await signUp(page, email);
  await expect(page.getByRole("banner")).toContainText("Robin’s life");
  await expect(account(page)).toContainText("R");
  await expect(page.getByText("Pottery").first()).toBeVisible();

  // Straight away, without waiting for the save
  await addItem(page, "Kites 12");
  await signOut(page);
  await expect(page.getByText("Pottery")).toHaveCount(0);
  await expect.poll(() => stored(page)).toEqual(["oversight-tour-seen"]);

  const other = await browser.newContext();
  const phone = await other.newPage();
  await signIn(phone, email);
  await expect(phone.getByText("Pottery").first()).toBeVisible();
  await expect(phone.getByText("Kites").first()).toBeVisible();
  await other.close();
});

test("one person's plan never reaches the next person's account", async ({ page }) => {
  const [first, second] = [newEmail(), newEmail()];
  await signUp(page, first, "First Person");
  await addItem(page, "Secret 77");
  await signOut(page);
  await signUp(page, second, "Second Person");
  await expect(account(page)).toHaveAccessibleName("Second Person, account");
  await expect(page.getByText("Secret")).toHaveCount(0);
  await signOut(page);
  await signIn(page, first);
  await expect(page.getByText("Secret").first()).toBeVisible();
});

test("an expired session protects the previous owner and restores the account on sign-in", async ({ page, context }) => {
  const [first, second] = [newEmail(), newEmail()];
  await signUp(page, second, "Second Person");
  await expect(account(page)).toBeVisible();
  await signOut(page);
  await signUp(page, first, "First Person");
  await addItem(page, "Pottery 85");
  await expect.poll(() => stored(page)).not.toContain("oversight-unsaved");

  await context.clearCookies();
  await page.reload();
  await expect(page.getByText("Sign in again to keep saving")).toBeVisible();
  await addItem(page, "Late 9");
  await expect.poll(() => stored(page)).toContain("oversight-unsaved");

  await signIn(page, second);
  await expect(page.getByText(`${first} has changes in this browser`)).toBeVisible();
  await page.getByRole("button", { name: `Sign in as ${first} instead` }).click();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("/");
  await expect(page.getByText("Pottery").first()).toBeVisible();
  await expect(page.getByText("Late")).toHaveCount(0);
  await expect.poll(() => stored(page)).not.toContain("oversight-unsaved");
});

test("signing out offline warns instead of losing changes", async ({ page, context }) => {
  await signUp(page, newEmail());
  await expect(account(page)).toBeVisible();
  await expect.poll(() => stored(page)).not.toContain("oversight-unsaved");
  await context.setOffline(true);
  await addItem(page, "Pottery 85");
  await account(page).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("dialog")).toContainText("Some changes aren’t saved yet", { timeout: 15_000 });
  await context.setOffline(false);
  await page.getByRole("button", { name: "Save and sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
});

test("signing out in one tab clears the others", async ({ page, context }) => {
  await signUp(page, newEmail());
  await addItem(page, "Pottery 85");
  await expect.poll(() => stored(page)).not.toContain("oversight-unsaved");
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByText("Pottery").first()).toBeVisible();
  await signOut(page);
  await expect(other.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(other.getByText("Pottery")).toHaveCount(0);
  await expect.poll(() => stored(other)).toEqual(["oversight-tour-seen"]);
});

test("settings change the name and the password", async ({ page }) => {
  const email = newEmail();
  await signUp(page, email);
  await account(page).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.getByLabel("Your name").fill("Ash Example");
  await page.getByLabel("Your name").press("Enter");
  await expect(account(page)).toHaveAccessibleName("Ash Example, account");
  await page.reload();
  await expect(page.getByLabel("Your name")).toHaveValue("Ash Example");

  await page.getByRole("button", { name: "Change…" }).click();
  await page.getByLabel("Current password").fill("not-the-password");
  await page.getByLabel(/New password/).fill("another-made-up-one");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "current password" })).toBeVisible();
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Changed. Other devices were signed out")).toBeVisible();

  await signOut(page);
  await signIn(page, email);
  await expect(page.getByRole("alert").filter({ hasText: "don’t match" })).toBeVisible();
  await signIn(page, email, "another-made-up-one");
  await expect(account(page)).toHaveAccessibleName("Ash Example, account");
});

test("an existing account replaces the guest plan without merging or uploading it", async ({ page, browser }) => {
  const email = newEmail();
  await signUp(page, email);
  await addItem(page, "Pottery 85");
  await expect.poll(() => stored(page)).not.toContain("oversight-unsaved");

  const other = await browser.newContext();
  const laptop = await other.newPage();
  await laptop.goto("/");
  await addItem(laptop, "Kayak 40");
  await expect(laptop.getByText("Kayak").first()).toBeVisible();
  await laptop.reload();
  await expect(laptop.getByText("Kayak").first()).toBeVisible();
  const uploads: string[] = [];
  laptop.on("request", r => { if (r.url().includes("/api/state") && r.postData()) uploads.push(r.postData()!); });
  await signIn(laptop, email);
  await expect(laptop.getByText("Pottery").first()).toBeVisible();
  await expect(laptop.getByText("Kayak")).toHaveCount(0);
  await expect.poll(() => stored(laptop)).not.toContain("oversight-current-plan-v3");
  await laptop.reload();
  expect(uploads).toEqual([]);
  await expect(laptop.getByText("Pottery").first()).toBeVisible();
  await other.close();
});

test("your year is made of the account's purchases, on any device", async ({ page, browser }) => {
  const heading = (on: Page) => on.getByRole("heading", { level: 1 });
  await page.goto("/wrapped");
  await expect(page.getByText("This one is made up.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in for your own" })).toHaveAttribute("href", "/sign-in?next=/wrapped");

  const buy = (count: number) =>
    page.evaluate((count) => {
      const transactions = Array.from({ length: count }, (_, day) => ({
        id: `made-up-${day}`, date: `2026-03-${String(day + 1).padStart(2, "0")}`, label: "Tea House", amount: 4, category: "Drinks › Tea",
      }));
      localStorage.setItem("oversight-spending-v1", JSON.stringify({ transactions, rules: {}, names: {} }));
    }, count);
  await buy(7);
  await page.reload();
  await expect(page.getByText("You have 7 purchases so far")).toBeVisible();
  await buy(25);

  const email = newEmail();
  await signUp(page, email);
  await signOut(page);

  const other = await browser.newContext();
  const phone = await other.newPage();
  await moveElsewhere(phone);
  await phone.goto("/sign-in?next=/wrapped");
  await phone.getByLabel("Email").fill(email);
  await phone.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await phone.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(phone.getByText("25 purchases, and every square is one of them.")).toBeVisible();
  await expect(phone.getByText("made up")).toHaveCount(0);
  await expect(heading(phone)).toHaveText("Your last few weeks");
  await other.close();
});

test("Explore shows the account's purchases and tags on another device", async ({ page, browser }) => {
  const email = newEmail();
  await signUp(page, email);
  await expect(account(page)).toBeVisible();
  await page.goto("/?view=explore&range=2026");
  await page.getByLabel("Tagged spending file").setInputFiles({
    name: "oversight-spending.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      format: "oversight-spending", version: 1, angles: [{ id: "need", label: "Need or want" }],
      merchants: [{ name: "Slice Theory", path: ["Food", "Pizza"], tags: { need: "Want" } }],
      purchases: [
        { date: "2026-01-02", amount: 20, merchant: "Slice Theory", label: "SLICE THEORY #12" },
        { date: "2026-01-09", amount: 30, merchant: "Slice Theory" },
      ],
    })),
  });
  await expect(page.locator("main .display-number .sr-only")).toHaveText("$50");
  await expect.poll(() => stored(page)).not.toContain("oversight-unsaved");

  const other = await browser.newContext({ reducedMotion: "reduce" });
  const phone = await other.newPage();
  await signIn(phone, email);
  await phone.waitForURL("/");
  await phone.goto("/?view=explore&range=2026");
  await expect(phone.locator("main .display-number .sr-only")).toHaveText("$50");
  // Every month of the year is here now, so another one is there right away and asks for nothing
  const asked: string[] = [];
  phone.on("request", (request) => asked.push(request.url()));
  await phone.getByRole("button", { name: /^Dates/ }).click();
  await phone.getByRole("button", { name: "January 2026" }).click();
  await expect(phone.locator("main .display-number .sr-only")).toHaveText("$50");
  await phone.getByRole("button", { name: "Earlier", exact: true }).click();
  await expect(phone.getByText("No purchases on these days.")).toBeVisible();
  expect(asked.filter((url) => /api\/(state|transactions)/.test(url)).map((url) => new URL(url).search.replace(/revision=\d+/, "")))
    .toEqual(["?month=2025-12&"]);
  await phone.getByRole("button", { name: "Later", exact: true }).click();
  await expect(phone.locator("main .display-number .sr-only")).toHaveText("$50");
  await expect(phone.getByLabel("Group by")).toContainText("Need or want");
  await phone.getByRole("button", { name: "Remove tags" }).click();
  await expect.poll(() => stored(phone)).not.toContain("oversight-unsaved");
  await other.close();

  await page.reload();
  await expect(page.locator("main .display-number .sr-only")).toHaveText("$50");
  await expect(page.getByRole("button", { name: "Describe with AI…" })).toBeVisible();
  await signOut(page);
  await expect.poll(() => stored(page)).toEqual(["oversight-tour-seen"]);
});

test("an existing session discards stale browser finances after loading the account", async ({ page }) => {
  await signUp(page, newEmail());
  await addItem(page, "Pottery 85");
  await expect.poll(() => stored(page)).not.toContain("oversight-unsaved");
  await page.evaluate(() => {
    localStorage.setItem("oversight-spending-v1", JSON.stringify({ transactions: [
      { id: "old", date: "2024-04-01", label: "Legacy tea", amount: 25 }
    ], rules: {}, names: {} }));
    localStorage.setItem("oversight-synced", JSON.stringify({ revision: 1, seen: { car: 75 } }));
  });
  const writes: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/api/state") && request.method() !== "GET") writes.push(request.url());
  });
  await page.reload();
  await expect(page.getByText("Pottery").first()).toBeVisible();
  expect(await stored(page)).not.toContain("oversight-spending-v1");
  expect(await stored(page)).not.toContain("oversight-synced");
  expect(writes).toEqual([]);
});

test("three open tabs that change something at once settle", async ({ page, context }) => {
  await signUp(page, newEmail());
  await addItem(page, "Pottery 85");
  await expect.poll(() => stored(page)).not.toContain("oversight-unsaved");
  const tabs = [page, await context.newPage(), await context.newPage()];
  for (const tab of tabs.slice(1)) {
    await tab.goto("/");
    await expect(tab.getByText("Pottery").first()).toBeVisible();
  }
  let calls = 0;
  context.on("request", (request) => { if (/\/api\/(state|transactions)/.test(request.url())) calls += 1; });
  await Promise.all(tabs.map((tab, index) => addItem(tab, `Thing${index} 1${index}`)));
  await page.waitForTimeout(8000);
  expect(calls).toBeGreaterThan(2);
  const settled = calls;
  await page.waitForTimeout(4000);
  expect(calls).toBe(settled);
});

test("month navigation shows progress, shares pending reads and caches even an empty month", async ({ page }) => {
  const saved = page.waitForResponse(r => r.url().endsWith("/api/state") && r.request().method() === "PUT" && r.ok());
  await signUp(page, newEmail());
  await saved;
  await page.goto("/?view=overview&range=2025-06");
  await expect(page.getByText(/Nothing for June 2025 yet/)).toBeVisible();

  const paths: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (["/api/auth/get-session", "/api/state", "/api/transactions"].includes(url.pathname)) paths.push(url.pathname);
  });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/transactions?*", async route => {
    await hold;
    await route.continue();
  });
  const previous = page.getByRole("button", { name: "Earlier" });
  const next = page.getByRole("button", { name: "Later" });
  await previous.click();
  await expect(page.getByText("Loading purchases for May 2025")).toBeAttached();
  await expect(page.getByText(/Nothing for May 2025 yet/)).toHaveCount(0);
  await expect.poll(() => paths.length).toBe(1);
  await next.click();
  await expect(page.getByText(/Nothing for June 2025 yet/)).toBeVisible();
  await previous.click();
  release();
  await expect(page.getByText(/Nothing for May 2025 yet/)).toBeVisible();
  await next.click();
  await previous.click();
  await expect(page.getByText(/Nothing for May 2025 yet/)).toBeVisible();
  expect(paths).toEqual(["/api/transactions"]);
});
