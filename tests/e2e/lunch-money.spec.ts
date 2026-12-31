import { expect, test, type Page, type Route } from "@playwright/test";

const KEY = "test-key-123";
const PURCHASES = Array.from({ length: 1200 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 11, 22) - Math.floor(index / 4) * 86_400_000);
  const kind = [
    { payee: "Loblaws", category_id: 11, to_base: 62.4 },
    { payee: "Pet Valu", category_id: 13, to_base: 18.25 },
    { payee: "Noodle House", category_id: 12, to_base: 27.1 },
    { payee: "Acme Payroll", category_id: 14, to_base: -210 },
  ][index % 4];
  return { id: index + 1, date: date.toISOString().slice(0, 10), currency: "cad", is_pending: false, status: "reviewed", ...kind, amount: String(kind.to_base) };
});
const account = (id: number, type: string, display_name: string, to_base: number) => ({
  id, type, display_name, name: display_name, to_base, balance: String(to_base), currency: "cad", status: "active",
});
const REPLIES: Record<string, object> = {
  "/me": { id: 1, primary_currency: "cad" },
  "/manual_accounts": { manual_accounts: [account(1, "real estate", "Condo", 612000), account(2, "vehicle", "Civic", 21500)] },
  "/plaid_accounts": {
    plaid_accounts: [
      account(1, "depository", "TD Chequing", 4210.55),
      account(2, "depository", "EQ Savings", 18400),
      account(3, "investment", "Wealthsimple TFSA", 46250.1),
      account(4, "investment", "Wealthsimple RRSP", 38900),
      account(5, "credit", "Amex Cobalt", 1312.4),
      account(6, "loan", "Condo mortgage", 431000),
      account(7, "credit", "Unused card", 0),
    ],
  },
  "/crypto/manual": { crypto_manual: [] },
  "/crypto/synced": { crypto_synced: [{ id: 1, provider: "kraken", balances: [{ to_base: 5120 }] }] },
  "/categories": {
    categories: [
      { id: 10, name: "Food", children: [{ id: 11, name: "Groceries" }, { id: 12, name: "Restaurants" }] },
      { id: 13, name: "Pets" },
      { id: 14, name: "Paycheque", is_income: true },
    ],
  },
};

/** Stands in for Lunch Money. Nothing in these tests leaves the machine. */
async function serveLunchMoney(page: Page, delay = 0) {
  await page.route("https://api.lunchmoney.dev/**", async (route: Route) => {
    const request = route.request();
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization" };
    const url = new URL(request.url());
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (request.headers().authorization !== `Bearer ${KEY}`) {
      return route.fulfill({ status: 401, headers, json: { message: "Unauthorized" } }).catch(() => {});
    }
    const path = url.pathname.replace("/v2", "");
    if (path !== "/transactions") return route.fulfill({ headers, json: REPLIES[path] }).catch(() => {});
    const offset = Number(url.searchParams.get("offset"));
    const until = offset + Number(url.searchParams.get("limit"));
    return route
      .fulfill({ headers, json: { transactions: PURCHASES.slice(offset, until), has_more: until < PURCHASES.length } })
      .catch(() => {});
  });
}

async function openImport(page: Page) {
  const option = page.getByRole("option", { name: "Import from Lunch Money" });
  // The palette loads after the page does.
  await expect(async () => {
    if (!(await option.isVisible())) await page.keyboard.press("ControlOrMeta+k");
    await expect(option).toBeVisible({ timeout: 500 });
  }).toPass();
  await page.keyboard.type("lunch");
  await option.click();
  await expect(page.getByLabel("API key")).toBeFocused();
}

async function openOwnPlan(page: Page) {
  await page.clock.install({ time: new Date("2026-12-22T12:00:00") });
  await page.addInitScript(() => localStorage.setItem("oversight-tour-seen", "1"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Try a sample plan" })).toBeVisible();
}

test("import accounts and transactions, then undo it all at once", async ({ page }) => {
  await serveLunchMoney(page);
  await openOwnPlan(page);
  await openImport(page);
  const dialog = page.getByRole("dialog");

  await page.keyboard.type("wrong");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("didn’t accept that key");

  await dialog.getByLabel("API key").fill(` ${KEY} `);
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("1,200 transactions")).toBeVisible();
  await expect(dialog).toContainText("in CAD");
  await expect(dialog.getByText("Unused card")).toHaveCount(0);
  await dialog.getByText("Civic").click();
  await dialog.getByRole("button", { name: "Next: your plan" }).click();

  // Every category as it was, each amount open to change.
  await expect(dialog.getByRole("region", { name: "Food" })).toContainText("Restaurants");
  await expect(dialog.getByRole("region", { name: "Income" })).toContainText("Paycheque");
  await dialog.getByLabel("Pets a month").fill("abc");
  await expect(dialog.getByRole("button", { name: "Import" })).toBeDisabled();
  await dialog.getByLabel("Pets a month").fill("100+20");
  await dialog.getByRole("button", { name: "Import" }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Imported 8 accounts, 1,200 transactions, and 4 plan items")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit Groceries/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit Pets/ })).toContainText("$120");
  await expect(page.getByRole("button", { name: /^Edit Paycheque/ })).toBeVisible();

  // Nothing is left to sort by hand.
  await page.getByRole("button", { name: /Actually spent in December/ }).click();
  await page.getByRole("radio", { name: "By category" }).click();
  const groups = page.getByRole("region", { name: "Transactions" });
  await expect(groups.getByRole("button", { name: /^Food/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "To sort" })).toHaveCount(0);

  await page.keyboard.press("2");
  const debts = page.getByRole("region", { name: "Debts" });
  await expect(debts).toContainText("Condo mortgage");
  await expect(debts).toContainText("Choose how you’ll pay it");
  const card = page.getByRole("button", { name: /Edit debt Amex Cobalt/ });
  await expect(card).toContainText("Assumed paid in full");
  // Saving the form is a person saying so, and undo brings the assumption back.
  await card.click();
  await expect(page.getByRole("dialog").getByLabel("Repayment")).toHaveValue("statement");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("Paid in full every statement");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(card).toContainText("Assumed paid in full");
  // Lunch Money's groups are all there is here, and a mortgage isn't Food.
  await page.getByRole("button", { name: /Edit debt Condo mortgage/ }).click();
  await page.getByRole("dialog").getByLabel("You pay").fill("2600");
  await expect(page.getByRole("dialog").getByLabel("Count the payment in")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const assets = page.getByRole("region", { name: "Assets" });
  await expect(assets).toContainText("Wealthsimple TFSA");
  await expect(assets).not.toContainText("Civic");

  // The key was only ever in the form.
  await page.waitForTimeout(500);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).toContain("Condo mortgage");
  expect(stored).not.toContain(KEY);

  await page.keyboard.press("ControlOrMeta+z");
  await expect(debts).toHaveCount(0);
  await expect(assets).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Actually spent/ })).toHaveCount(0);
});

test("a second import updates what’s there, and leaves out what was left out", async ({ page }) => {
  await serveLunchMoney(page);
  await openOwnPlan(page);
  for (const round of [1, 2]) {
    await openImport(page);
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("API key").fill(KEY);
    await dialog.getByRole("button", { name: "Connect" }).click();
    const civic = dialog.getByRole("checkbox", { name: /Civic/ });
    if (round === 1) await civic.uncheck();
    else await expect(civic).not.toBeChecked();
    if (round === 1) await dialog.getByRole("button", { name: "Next: your plan" }).click();
    await dialog.getByRole("button", { name: "Import" }).click();
    await expect(dialog).toHaveCount(0);
  }
  await page.keyboard.press("2");
  await expect(page.getByRole("button", { name: /Edit asset TD Chequing/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /Edit debt Amex Cobalt/ })).toHaveCount(1);
});

test("from Overview, a bank file doesn’t count the same purchases again", async ({ page }) => {
  await serveLunchMoney(page);
  await openOwnPlan(page);
  await page.goto("/?view=transactions&month=2026-12");
  const openMenu = () => page.getByRole("button", { name: "Import", exact: true }).click();
  await openMenu();
  await page.getByRole("menuitem", { name: "Lunch Money" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("API key").fill(KEY);
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Next: your plan" }).click();
  await dialog.getByRole("button", { name: "Import" }).click();
  await expect(dialog).toHaveCount(0);

  await page.goto("/?view=transactions&month=2026-12");
  await openMenu();
  await page.getByRole("menuitem", { name: "Bank CSV file" }).click();
  const csv = "12/14/2026,LOBLAWS #1029 TORONTO,62.40,,900.00\n12/16/2026,NEW SHOP,10.00,,890.00";
  await page
    .getByLabel("Bank CSV files")
    .setInputFiles({ name: "bank.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(dialog).toContainText("1 already here, so left out.");
  await expect(dialog.getByRole("button", { name: "Import 1" })).toBeEnabled();
});

test("closing it part way stops it and forgets the key", async ({ page }) => {
  await serveLunchMoney(page, 400);
  await openOwnPlan(page);
  await openImport(page);
  await page.getByLabel("API key").fill(KEY);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Transactions read")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openImport(page);
  await expect(page.getByLabel("API key")).toHaveValue("");
});

for (const [name, width, height] of [["narrow phone", 360, 740], ["small tablet", 744, 700], ["short landscape", 780, 360]] as const) {
  test(`fits a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await serveLunchMoney(page);
    await openOwnPlan(page);
    await openImport(page);
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("API key").fill(KEY);
    await page.keyboard.press("Enter");
    await dialog.getByRole("button", { name: "Next: your plan" }).click();
    const submit = dialog.getByRole("button", { name: "Import" });
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport();
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    await submit.click();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test("shows the whole tree, what’s in the plan already, and what has no category", async ({ page }) => {
  await serveLunchMoney(page);
  await page.route(/api\.lunchmoney\.dev\/v2\/(transactions|categories)/, (route) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (route.request().url().includes("categories")) {
      const children = [{ id: 21, name: "Shopping" }, { id: 22, name: "Food" }, { id: 23, name: "Tech" }];
      return route.fulfill({ headers, json: { categories: [{ id: 20, name: "🎉 Wants", children }] } });
    }
    const row = (id: number, date: string, payee: string, to_base: number, category_id: number | null) =>
      ({ id, date, payee, to_base, amount: String(to_base), currency: "cad", is_pending: false, status: "reviewed", category_id });
    // Three quiet years, then a busier one.
    const transactions = Array.from({ length: 36 }, (_, index) => {
      const date = `${2023 + Math.floor((index + 11) / 12)}-${String(((index + 11) % 12) + 1).padStart(2, "0")}-05`;
      return [21, 22, 23].map((category, part) => row(index * 3 + part + 1, date, `Shop ${category}`, index < 24 ? 10 : 100, category));
    }).flat();
    return route.fulfill({ headers, json: { transactions: [...transactions, row(900, "2026-12-10", "Loblaws", 340, null)], has_more: false } });
  });
  await openOwnPlan(page);
  const dialog = page.getByRole("dialog");
  const start = async () => {
    await openImport(page);
    await dialog.getByLabel("API key").fill(KEY);
    await dialog.getByLabel("Transactions from").selectOption("36");
    await dialog.getByRole("button", { name: "Connect" }).click();
  };
  await start();
  const rate = dialog.getByLabel("Condo mortgage interest a year, in percent");
  await expect(rate).toHaveValue("4.7");
  await expect(dialog.getByLabel(/Amex Cobalt interest/)).toHaveCount(0);
  await rate.fill("lots");
  await expect(dialog.getByRole("button", { name: "Next: your plan" })).toBeDisabled();
  await rate.fill("3.9%");
  await dialog.getByRole("button", { name: "Next: your plan" }).click();

  // The last year unless asked, and everything on request.
  const wants = dialog.getByRole("region", { name: "🎉 Wants" });
  await expect(dialog.getByLabel("Shopping a month")).toHaveValue("100");
  await dialog.getByLabel("Averages over").selectOption({ label: "all 36 months" });
  await expect(dialog.getByLabel("Shopping a month")).toHaveValue("40");
  await dialog.getByLabel("Averages over").selectOption({ label: "the last 12 months" });
  await expect(dialog.getByRole("region", { name: "Uncategorized" })).toContainText("$340 so far this month");
  await wants.getByRole("checkbox", { name: "Tech" }).uncheck();
  await wants.getByRole("checkbox", { name: "Food" }).uncheck();
  await dialog.getByRole("button", { name: "Import" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Debts" })).toContainText("3.9%");
  const spent = page.getByRole("button", { name: /Actually spent in December/ });
  await expect(spent).toContainText("$340 uncategorized");

  await start();
  await dialog.getByRole("button", { name: "Next: your plan" }).click();
  await expect(wants).toContainText(/Shopping.*Already in your plan/);
  await expect(wants.getByRole("checkbox")).toHaveCount(2);
  await page.keyboard.press("Escape");

  await spent.click();
  await page.getByRole("button", { name: /to sort/ }).click();
  await expect(page.getByRole("region", { name: "To sort" })).toContainText("Loblaws");
});

test("start over without an account clears this browser", async ({ page }) => {
  await serveLunchMoney(page);
  await openOwnPlan(page);
  await openImport(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("API key").fill(KEY);
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Next: your plan" }).click();
  await dialog.getByRole("button", { name: "Import" }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto("/?view=settings");
  await page.getByRole("button", { name: "Start over…" }).click();
  await expect(dialog.getByRole("list", { name: "What goes" })).toContainText("1,200 transactions");
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download a backup" }).click();
  expect((await download).suggestedFilename()).toContain("oversight-backup");
  await dialog.getByRole("button", { name: "Erase everything" }).click();
  await expect(page.getByRole("button", { name: "Try a sample plan" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Try a sample plan" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("oversight-spending-v1") ?? "")).not.toContain("Loblaws");
});
