import { expect, test, type Page } from "@playwright/test";

const CSV = [
  "12/01/2026,RENT DECEMBER,1850.00,,3000.00",
  "12/02/2026,LOBLAWS #1029 TORONTO,142.35,,2857.65",
  "12/04/2026,NETFLIX.COM,20.99,,2836.66",
  "12/05/2026,ACME WIDGETS 12,64.50,,2772.16",
  "12/09/2026,LOBLAWS #1029 TORONTO,161.20,,2610.96",
  "12/11/2026,ACME WIDGETS 14,35.50,,2575.46",
  "12/12/2026,UBER* EATS,48.75,,2526.71",
  "12/15/2026,PAYROLL ACME INC,,2700.00,5226.71",
  "12/16/2026,VISA PAYMENT,600.00,,4626.71",
  "12/17/2026,ESSO 4411,58.40,,4568.31",
  "12/18/2026,TIM HORTONS #221,6.85,,4561.46",
  "12/20/2026,TTC PRESTO,40.00,,4521.46",
].join("\n");

const bankFile = { name: "december.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) };

async function openSample(page: Page) {
  await page.clock.install({ time: new Date("2026-12-22T12:00:00") });
  await page.goto("/");
  await page.getByRole("button", { name: "Try a sample plan" }).click();
  await expect(page.getByRole("button", { name: /^Edit Rent/ })).toBeVisible();
  await page.keyboard.press("Escape");
}

async function importBank(page: Page) {
  await page.goto("/?view=transactions&month=2026-12");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("menuitem", { name: "Bank CSV file" }).click();
  await page.getByLabel("Bank CSV files").setInputFiles(bankFile);
  await page.getByRole("button", { name: "Import 12" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

const byCategory = (page: Page) => page.getByRole("radio", { name: "By category" }).click();

test.beforeEach(async ({ page }) => openSample(page));

test("import a bank file, sort a shop once, and see it against the plan", async ({ page }) => {
  // Plan says nothing about transactions until there are some.
  await expect(page.getByText(/actually spent/i)).toHaveCount(0);
  await page.getByRole("radio", { name: "Overview" }).first().click();
  await expect(page).toHaveURL(/view=overview/);
  await importBank(page);

  const main = page.getByRole("main");
  await expect(main).toContainText("$2,429");
  const unsorted = page.getByRole("region", { name: "To sort" });
  await unsorted.getByRole("button", { name: /^2 to sort/ }).click();
  await expect(unsorted.getByRole("listitem")).toHaveCount(2);
  await unsorted.getByLabel("Where ACME WIDGETS 14 belongs").selectOption({ label: "Hobbies" });
  await expect(unsorted.getByRole("listitem")).toHaveCount(1);

  await byCategory(page);
  const plan = page.getByRole("region", { name: "Transactions" });
  await plan.getByRole("button", { name: /^Wants/ }).click();
  await expect(plan.getByText("$100 of $120")).toBeVisible();
  // Pay and the card payment are set aside, not spent.
  await expect(page.getByRole("button", { name: "Not counted 1" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Transfers 1 · $600" })).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(unsorted.getByRole("listitem")).toHaveCount(2);

  // The same file again adds nothing.
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("menuitem", { name: "Bank CSV file" }).click();
  await page.getByLabel("Bank CSV files").setInputFiles(bankFile);
  await expect(page.getByRole("button", { name: "Nothing new" })).toBeDisabled();
});

test("it’s kept between visits and in backups, but never shared", async ({ page, context }) => {
  const sharedBefore = await shareLink(page);
  await expect(page.getByText("Your transactions aren’t shared")).toHaveCount(0);
  await importBank(page);
  await page.waitForTimeout(400);

  expect(await shareLink(page, "Your transactions aren’t shared")).toBe(sharedBefore);

  await page.getByRole("button", { name: "More" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download backup" }).click();
  const backup = await (await download).path();
  await expect(page.getByRole("button", { name: /Actually spent in December/ })).toContainText("$2,429");

  // Another visit, in a new tab, which then clears everything for both.
  const newTab = await context.newPage();
  await newTab.clock.install({ time: new Date("2026-12-22T12:00:00") });
  await newTab.goto("/?view=transactions&month=2026-12");
  await expect(newTab.getByRole("main")).toContainText("$2,429");
  await newTab.getByRole("button", { name: "Clear December" }).click();
  await expect(newTab.getByText(/Nothing for December yet/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Actually spent in December/ })).toHaveCount(0);

  await newTab.keyboard.press("ControlOrMeta+k");
  await newTab.getByRole("option", { name: "Import Budget" }).click();
  await newTab.getByLabel("Backup file").setInputFiles(backup);
  await expect(newTab.getByRole("main")).toContainText("$2,429");
});

async function shareLink(page: Page, note?: string): Promise<string> {
  await page.goto("/");
  await expect(page.getByRole("button", { name: /^Edit Rent/ })).toBeVisible();
  await page.keyboard.press("s");
  const dialog = page.getByRole("dialog");
  if (note) await expect(dialog.getByText(note)).toBeVisible();
  const code = await dialog.getByLabel("Budget code").inputValue();
  expect(code.length).toBeGreaterThan(50);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  return code;
}

test("type a purchase, then correct and remove it", async ({ page }) => {
  await page.goto("/?view=transactions&month=2026-12");
  await expect(page.getByLabel("Add a purchase")).toBeVisible();
  await page.keyboard.press("n");
  await expect(page.getByLabel("Add a purchase")).toBeFocused();
  await page.keyboard.type("Groceries 40");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await byCategory(page);
  const list = page.getByRole("region", { name: "Transactions" });
  await expect(list.getByRole("button", { name: /^Needs/ })).toContainText("$40 of");
  // Every level opens the same way, down to the purchase.
  await list.getByRole("button", { name: /^Needs/ }).click();
  await list.getByRole("button", { name: /^Groceries.*of/ }).click();
  await list.getByRole("button", { name: /Groceries\s*Dec 22/ }).click();
  await page.getByRole("button", { name: "Remove Groceries" }).click();
  await expect(page.getByText(/Nothing for December yet/)).toBeVisible();
});

test("months, going back, and a file that isn’t one", async ({ page }) => {
  await page.goto("/?view=transactions&month=2026-12");
  await expect(page.getByRole("button", { name: "Later" })).toBeDisabled();
  await page.getByRole("button", { name: "Earlier" }).click();
  await expect(page.getByRole("main")).toContainText("November 2026");

  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("menuitem", { name: "Bank CSV file" }).click();
  await page.getByLabel("Bank CSV files").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("notes.txt");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.keyboard.press("2");
  await expect(page).not.toHaveURL(/month=/);
  await expect(page.getByRole("button", { name: /^Edit Rent/ })).toBeVisible();
});

test("fits a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await importBank(page);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await byCategory(page);
  await page.getByRole("region", { name: "Transactions" }).getByRole("button", { name: /^Needs/ }).click();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test("mark a transfer, link its other side, and take them apart", async ({ page }) => {
  await page.goto("/?view=transactions&month=2026-12");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("menuitem", { name: "Bank CSV file" }).click();
  await page.getByLabel("Bank CSV files").setInputFiles({
    name: "two.csv", mimeType: "text/csv",
    buffer: Buffer.from("12/10/2026,QUESTBANK,500.00,,3000.00\n12/11/2026,DEPOSIT ONLINE,,500.00,3500.00\n12/12/2026,LOBLAWS,40.00,,3460.00"),
  });
  await page.getByRole("button", { name: "Import 3" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const main = page.getByRole("main");
  await expect(main).toContainText("$540");
  await page.getByRole("button", { name: /^2 to sort|^1 to sort/ }).click();
  await page.getByLabel("Where QUESTBANK belongs").selectOption({ label: "Transfer between my accounts" });
  await expect(page.getByText("Marked QUESTBANK as a transfer")).toBeVisible();
  await expect(main).not.toContainText("$540");

  await byCategory(page);
  const transfers = page.getByRole("region", { name: "Transfers" });
  const rest = page.getByRole("button", { name: /^Not counted/ });
  await transfers.getByRole("button", { name: "Transfers 1 · $500" }).click();
  await transfers.getByRole("button", { name: /QUESTBANK/ }).click();
  await expect(rest).toHaveText("Not counted 1");
  await transfers.getByLabel("Where QUESTBANK belongs").selectOption({ label: "Dec 11 · DEPOSIT ONLINE" });
  await expect(transfers.getByText("Linked with its other side")).toBeVisible();
  await expect(rest).toHaveCount(0);
  await expect(transfers.getByRole("button", { name: "Transfers 1 · $500" })).toBeVisible();

  await transfers.getByLabel("Where QUESTBANK belongs").selectOption({ label: "Transfer between my accounts" });
  await expect(transfers.getByRole("button", { name: "Transfers 2 · $1,000" })).toBeVisible();
});

test("a category can be kept for transfers, out of the plan’s totals", async ({ page }) => {
  const spending = page.locator('[data-tour="spending"]');
  const before = await spending.innerText();
  await page.getByRole("button", { name: "Wants options" }).click();
  await page.getByRole("menuitem", { name: "Counts as transfers" }).click();
  await expect(page.getByText("Moves between your own accounts, so not part of your totals")).toBeVisible();
  await expect.poll(() => spending.innerText()).not.toBe(before);
  await page.getByRole("button", { name: "Wants options" }).click();
  await page.getByRole("menuitem", { name: "Counts as transfers" }).click();
  await expect.poll(() => spending.innerText()).toBe(before);
});

test("a transfer to a planned debt counts as its payment", async ({ page }) => {
  await page.getByRole("button", { name: "Add debt" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Payment", { exact: true }).selectOption({ label: "Rent ($1,850)" });
  await dialog.getByLabel("You owe").fill("24000");
  await dialog.getByRole("button", { name: "Add debt" }).click();
  await expect(dialog).toHaveCount(0);

  await page.goto("/?view=transactions&month=2026-12");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("menuitem", { name: "Bank CSV file" }).click();
  await page.getByLabel("Bank CSV files").setInputFiles({
    name: "loan.csv", mimeType: "text/csv", buffer: Buffer.from("12/10/2026,LOAN 4411,1800.00,,3000.00\n12/12/2026,LOBLAWS,40.00,,2960.00"),
  });
  await page.getByRole("button", { name: "Import 2" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: /to sort/ }).click();
  const picker = page.getByLabel("Where LOAN 4411 belongs");
  // Its own option, under “Transfer to”: Rent is also a place to sort purchases.
  const toRent = picker.locator("optgroup[label='Transfer to'] option", { hasText: "Rent" });
  await picker.selectOption((await toRent.getAttribute("value"))!);

  await expect(page.getByRole("region", { name: "Transfers" })).toHaveCount(0);
  await byCategory(page);
  const plan = page.getByRole("region", { name: "Transactions" });
  await plan.getByRole("button", { name: /^Needs/ }).click();
  await plan.getByRole("button", { name: /^Housing/ }).click();
  await expect(plan.getByText("$1,800 of $1,850")).toBeVisible();
  await expect(page.getByRole("main")).toContainText("$1,840");
});

test("the newest come first, and the icon says where each one went and changes it", async ({ page }) => {
  await importBank(page);
  const list = page.getByRole("region", { name: "Transactions" });
  const lines = list.locator("[data-transaction]");
  await expect(lines.first()).toContainText("TTC PRESTO");
  await expect(lines.last()).toContainText("RENT DECEMBER");

  const netflix = lines.filter({ hasText: "NETFLIX" });
  await netflix.getByRole("button", { expanded: false }).click();
  const pill = netflix.getByLabel("Where NETFLIX.COM belongs");
  await expect(pill.locator("option:checked")).toHaveText("Subscriptions");
  await pill.selectOption({ label: "Hobbies" });
  await expect(page.getByText("Sorted NETFLIX.COM")).toBeVisible();
  await expect(netflix).toContainText("Hobbies");
});

test("longer stretches, and the plan for as long", async ({ page }) => {
  await importBank(page);
  const main = page.getByRole("main");
  const planned = async () => Number((await main.innerText()).match(/the \$([\d,]+) you planned/)![1].replaceAll(",", ""));
  const month = await planned();
  await page.getByRole("button", { name: /^Dates/ }).click();
  await page.getByRole("button", { name: "Last 3 months" }).click();
  await expect(main).toContainText("Spent in the last 3 months so far");
  expect(Math.abs((await planned()) - month * 3)).toBeLessThanOrEqual(3);
  await expect(main).toContainText("$2,429");
});

test("net worth is a tap away, with what it’s made of", async ({ page }) => {
  await page.keyboard.press("1");
  await page.getByRole("radio", { name: /^Net worth/ }).click();
  await page.getByRole("button", { name: "Something you own" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Savings account");
  await dialog.getByLabel(/worth/i).first().fill("12000");
  await dialog.getByRole("button", { name: "Add asset" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("radio", { name: /^Net worth/ })).toContainText("$12,000");
  await expect(page.getByRole("region", { name: "Spending and net worth" }).getByRole("listitem")).toContainText("Cash $12,000");
});
