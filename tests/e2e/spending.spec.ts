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
  await page.goto("/?month=2026-12");
  await page.getByRole("button", { name: "Import from your bank" }).click();
  await page.getByLabel("Bank CSV files").setInputFiles(bankFile);
  await page.getByRole("button", { name: "Import 12" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test.beforeEach(async ({ page }) => openSample(page));

test("import a bank file, sort a shop once, and see it against the plan", async ({ page }) => {
  await page.getByRole("button", { name: /Compare it with what you actually spent in December/ }).click();
  await expect(page).toHaveURL(/month=2026-12/);
  await importBank(page);

  const main = page.getByRole("main");
  await expect(main).toContainText("$2,429");
  const unsorted = page.getByRole("region", { name: "To sort" });
  await expect(unsorted.getByRole("listitem")).toHaveCount(2);
  await unsorted.getByLabel("Where ACME WIDGETS 14 belongs").selectOption({ label: "Hobbies" });
  await expect(unsorted.getByRole("listitem")).toHaveCount(1);

  const plan = page.getByRole("region", { name: "Planned and actual" });
  await plan.getByRole("button", { name: /^Wants/ }).click();
  await expect(plan.getByText("$100 of $120")).toBeVisible();
  // Pay and the card payment are set aside, not spent.
  await expect(page.getByRole("button", { name: "Not counted 2" })).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(unsorted.getByRole("listitem")).toHaveCount(2);

  // The same file again adds nothing.
  await page.getByRole("button", { name: "Import from your bank" }).click();
  await page.getByLabel("Bank CSV files").setInputFiles(bankFile);
  await expect(page.getByRole("button", { name: "Nothing new" })).toBeDisabled();
});

test("it lasts through a reload, but not in a new session, a link or a backup", async ({ page, context }) => {
  const sharedBefore = await shareLink(page);
  await importBank(page);
  await page.reload();
  await expect(page.getByRole("main")).toContainText("$2,429");

  expect(await shareLink(page)).toBe(sharedBefore);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(kept).not.toContain("LOBLAWS");
  expect(page.url()).not.toContain("LOBLAWS");

  await page.goto("/");
  await page.getByRole("button", { name: "More" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download backup" }).click();
  const stream = await (await download).createReadStream();
  let backup = "";
  for await (const chunk of stream) backup += chunk;
  expect(backup).toContain("Groceries");
  expect(backup).not.toContain("LOBLAWS");

  const newTab = await context.newPage();
  await newTab.goto("/?month=2026-12");
  await expect(newTab.getByText(/Nothing for December yet/)).toBeVisible();
});

async function shareLink(page: Page): Promise<string> {
  await page.goto("/");
  await page.keyboard.press("s");
  const link = await page.getByRole("dialog").locator("input").first().inputValue();
  await page.keyboard.press("Escape");
  return link;
}

test("type a purchase, then correct and remove it", async ({ page }) => {
  await page.goto("/?month=2026-12");
  await page.keyboard.press("n");
  await expect(page.getByLabel("Add a purchase")).toBeFocused();
  await page.keyboard.type("Groceries 40");
  await page.keyboard.press("Enter");
  const needs = page.getByRole("region", { name: "Planned and actual" }).getByRole("button", { name: /^Needs/ });
  await expect(needs).toContainText("$40 of");
  await needs.click();
  await page.getByRole("button", { name: /Dec 22 Groceries/ }).click();
  await page.getByRole("button", { name: "Remove Groceries" }).click();
  await expect(page.getByText(/Nothing for December yet/)).toBeVisible();
});

test("months, going back, and a file that isn’t one", async ({ page }) => {
  await page.goto("/?month=2026-12");
  await expect(page.getByRole("button", { name: "Next month" })).toBeDisabled();
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("main")).toContainText("November 2026");

  await page.getByRole("button", { name: "Import from your bank" }).click();
  await page.getByLabel("Bank CSV files").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("notes.txt");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.keyboard.press("1");
  await expect(page).not.toHaveURL(/month=/);
  await expect(page.getByRole("button", { name: /^Edit Rent/ })).toBeVisible();
});

test("fits a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await importBank(page);
  await page.getByRole("region", { name: "Planned and actual" }).getByRole("button", { name: /^Needs/ }).click();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});
