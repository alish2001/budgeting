import { expect, test, type Page } from "@playwright/test";

const FILE = JSON.stringify({
  format: "oversight-spending",
  version: 1,
  angles: [{ id: "need", label: "Need or want" }],
  merchants: [
    { name: "Slice Theory", path: ["Food", "Pizza"], tags: { need: "Want" } },
    { name: "Green Basket", path: ["Food", "Groceries"], tags: { need: "Need" } },
    { name: "Mystery Shop", path: ["Things"], tags: { need: "Want" }, unsure: true },
  ],
  purchases: [
    { date: "2026-01-02", amount: 20, merchant: "Slice Theory", label: "SLICE THEORY #12" },
    { date: "2026-01-09", amount: 30, merchant: "Slice Theory" },
    { date: "2026-01-04", amount: 100, merchant: "Green Basket" },
    { date: "2026-01-05", amount: 50, merchant: "Mystery Shop", note: "No idea" },
  ],
});

test.use({ reducedMotion: "reduce" });

const total = (page: Page) => page.locator("main .display-number .sr-only");
const list = (page: Page) => page.locator("main ul").getByRole("button");

async function openWithFile(page: Page) {
  await page.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
  await page.goto("/?view=flow&show=actual&range=2026");
  await page.getByLabel("Tagged spending file").setInputFiles({
    name: "oversight-spending.json",
    mimeType: "application/json",
    buffer: Buffer.from(FILE),
  });
  await expect(total(page)).toHaveText("$200");
  await page.getByRole("radio", { name: "Bubbles" }).click();
}

test("opens from the command menu and shows made-up spending", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
  await page.goto("/");
  await page.getByRole("button", { name: "Open command menu" }).waitFor();
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByPlaceholder(/command|search/i)).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.type("zoom");
  await page.getByRole("option", { name: "Explore Spending" }).click();
  await page.getByRole("button", { name: "Try it with made-up spending" }).click();
  await expect(page.getByRole("button", { name: /^Food, / })).toBeVisible();
  await page.getByRole("button", { name: "Use my own" }).click();
  await expect(page.getByRole("button", { name: "Copy instructions" })).toBeVisible();
});

test("reads a file, keeps it, and never puts it in the address", async ({ page }) => {
  await openWithFile(page);
  await page.reload();
  await expect(total(page)).toHaveText("$200");
  await page.getByRole("radio", { name: "Bubbles" }).click();
  await page.locator('[data-bubble="Food"]').click();
  await expect(total(page)).toHaveText("$150");
  expect(page.url()).toMatch(/\/\?view=flow&show=actual&range=all$/);
});

/** Purchases as a sync leaves them, with nothing described yet. */
const SYNCED = {
  transactions: [
    { id: "lunchmoney:1", date: "2026-01-02", label: "Slice Theory", amount: 20, category: "Dining › Restaurants" },
    { id: "lunchmoney:2", date: "2026-01-09", label: "Slice Theory", amount: 30, category: "Dining › Restaurants" },
    { id: "lunchmoney:3", date: "2026-01-05", label: "Green Basket", amount: 100, category: "Groceries" },
    { id: "lunchmoney:4", date: "2026-01-20", label: "Green Basket", amount: 40, category: "Groceries" },
    { id: "lunchmoney:5", date: "2026-01-21", label: "Card payment", amount: 900, target: "skip" },
  ],
  rules: {},
  names: {},
};

test("shows synced purchases by themselves, and a file only describes them", async ({ page }) => {
  await page.addInitScript((spending) => {
    localStorage.setItem("oversight-tour-seen", "true");
    if (!localStorage.getItem("oversight-spending-v1")) localStorage.setItem("oversight-spending-v1", spending);
  }, JSON.stringify(SYNCED));
  await page.goto("/?view=flow&show=actual&range=2026");
  await expect(total(page)).toHaveText("$190");
  await page.getByRole("radio", { name: "Bubbles" }).click();
  await expect(page.locator('[data-bubble="Dining"]')).toBeVisible();

  await page.getByRole("button", { name: "Describe with AI…" }).click();
  await page.getByLabel("Tagged spending file").setInputFiles({
    name: "oversight-spending.json", mimeType: "application/json", buffer: Buffer.from(FILE),
  });
  // January is here already, so the Mystery Shop doesn't join it. The later Green Basket is described too.
  await expect(page.getByText("1 purchase in the file didn’t match any of yours")).toBeVisible();
  await expect(total(page)).toHaveText("$190");
  await list(page).filter({ hasText: "Food" }).click();
  await expect(list(page).filter({ hasText: "Groceries" })).toContainText("$140");

  await page.getByRole("button", { name: "Back to All spending" }).click();
  await page.getByRole("button", { name: "Remove tags" }).click();
  await expect(page.locator('[data-bubble="Dining"]')).toBeVisible();
  await page.getByRole("banner").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator('[data-bubble="Food"]')).toBeVisible();
});

test("a file from before tags were stored with purchases moves over once", async ({ page }) => {
  await page.addInitScript((file) => {
    localStorage.setItem("oversight-tour-seen", "true");
    if (!sessionStorage.getItem("seeded")) localStorage.setItem("oversight-lens-v1", file);
    sessionStorage.setItem("seeded", "true");
  }, FILE);
  await page.goto("/?view=flow&show=actual&range=2026");
  await expect(total(page)).toHaveText("$200");
  expect(await page.evaluate(() => localStorage.getItem("oversight-lens-v1"))).toBeNull();
  await page.reload();
  await expect(total(page)).toHaveText("$200");
  await page.getByRole("radio", { name: "Bubbles" }).click();
  await expect(page.locator('[data-bubble="Food"]')).toBeVisible();
});

test("goes into bubbles and back out, by click, button and browser", async ({ page }) => {
  await openWithFile(page);
  await expect(page.getByRole("button", { name: /^Back to/ })).toHaveCount(0);
  await page.locator('[data-bubble="Food"]').click();
  await expect(page.locator('[data-bubble="Pizza"]')).toBeVisible();
  await page.getByRole("button", { name: "Back to All spending" }).click();
  await expect(total(page)).toHaveText("$200");

  await list(page).filter({ hasText: "Food" }).click();
  await list(page).filter({ hasText: "Pizza" }).click();
  // Pizza holds a single shop, so this goes straight to its visits.
  await expect(page.getByLabel("Where you are")).toContainText("Slice Theory");
  await list(page).filter({ hasText: "Jan 2" }).click();
  await expect(page.getByText("On your statement: SLICE THEORY #12")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(total(page)).toHaveText("$150");
  await page.goBack();
  await expect(total(page)).toHaveText("$50");
  await page.goBack();
  await expect(total(page)).toHaveText("$150");
  await page.goBack();
  await expect(total(page)).toHaveText("$200");
});

test("scrolling moves in and out, and dragging doesn’t count as a click", async ({ page }) => {
  await openWithFile(page);
  const food = (await page.locator('[data-bubble="Food"] circle').boundingBox())!;
  const middle = { x: food.x + food.width / 2, y: food.y + food.height / 2 };
  await page.mouse.move(middle.x, middle.y);
  await expect(async () => {
    await page.mouse.wheel(0, -120);
    await expect(total(page)).toHaveText("$150", { timeout: 200 });
  }).toPass();
  await expect(page.locator('[data-bubble="Groceries"]')).toBeVisible();

  await page.mouse.down();
  await page.mouse.move(middle.x + 30, middle.y + 10, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByLabel("Where you are")).toContainText("Food");

  await expect(async () => {
    await page.mouse.wheel(0, 120);
    await expect(page.getByRole("button", { name: "Zoom out" })).toBeDisabled({ timeout: 200 });
  }).toPass();
  await expect(total(page)).toHaveText("$200");
});

test("regroups by another angle in every look", async ({ page }) => {
  await openWithFile(page);
  await page.getByLabel("Group by").selectOption({ label: "Need or want" });
  await expect(total(page)).toHaveText("$200");
  await expect(page.locator('[data-bubble="Need"]')).toBeVisible();

  await page.getByRole("radio", { name: "Streams" }).click();
  await page.getByRole("button", { name: "Want, $100" }).press("Enter");
  await expect(total(page)).toHaveText("$100");
  await page.getByRole("button", { name: "Back out of Want" }).click();

  await page.getByRole("radio", { name: "Categories" }).click();
  await expect(list(page).filter({ hasText: "Things" })).toBeVisible();
  await page.getByRole("button", { name: "Less detail" }).click();
  await expect(list(page).filter({ hasText: "Things" })).toHaveCount(0);
});

test("takes pasted text and says when it can't read it", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
  await page.goto("/?view=flow&show=actual&range=2026");
  await page.getByRole("button", { name: "Copy instructions" }).waitFor();
  const paste = (text: string) =>
    page.evaluate((value) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", value);
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
    }, text);
  await paste("hello");
  await expect(page.locator("main [role=alert]")).toContainText("couldn’t be read");
  await paste(FILE);
  await expect(total(page)).toHaveText("$200");
});

test.describe("what was really spent, by date", () => {
  /** On the 1st, when this month has nothing yet. */
  const NOW = new Date("2027-01-01T12:00:00");
  const purchase = (id: number, date: string, label: string, amount: number, more = {}) =>
    ({ id: `lunchmoney:${id}`, date, label, amount, ...more });
  const LOG = JSON.stringify({
    transactions: [
      purchase(1, "2026-12-05", "Green Basket", 100, { category: "Groceries" }),
      purchase(2, "2026-12-20", "Slice Theory", 50, { category: "Dining" }),
      purchase(3, "2026-12-15", "Acme Payroll", -1000, { target: "skip" }),
      purchase(4, "2026-12-16", "Payment - thank you", -400, { target: "skip" }),
      purchase(5, "2026-11-05", "Green Basket", 80, { category: "Groceries" }),
      purchase(6, "2026-08-05", "Green Basket", 7, { category: "Groceries" }),
    ],
    rules: {},
    names: {},
  });

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await page.addInitScript((log) => {
      localStorage.setItem("oversight-tour-seen", "true");
      localStorage.setItem("oversight-spending-v1", log);
    }, LOG);
  });

  test("starts with the last three months as streams, and steps through others", async ({ page }) => {
    await page.goto("/?view=flow");
    await expect(page.getByRole("radio", { name: "Actual" })).toBeChecked();
    await expect(page.getByRole("radio", { name: "Streams" })).toBeChecked();
    await expect(total(page)).toHaveText("$230");

    await page.getByRole("button", { name: /^Dates/ }).click();
    await page.getByRole("button", { name: "Earlier year" }).click();
    await page.getByRole("button", { name: "December 2026" }).click();
    await expect(total(page)).toHaveText("$150");
    // Pay counts, paying a card doesn't
    await expect(page.locator("main dl")).toContainText("$1,000");
    await expect(page.locator("main dl")).toContainText("$850");
    await expect(page.getByRole("group", { name: "Where $150 went" }).getByLabel(/^Left over, \$850/)).toBeVisible();

    await page.getByRole("button", { name: "Earlier", exact: true }).click();
    await expect(total(page)).toHaveText("$80");
    await page.getByRole("button", { name: "Earlier", exact: true }).click();
    await expect(page.getByText("No purchases on these days.")).toBeVisible();
    expect(page.url()).toContain("range=2026-10");
  });

  test("any two dates, a year and all time", async ({ page }) => {
    await page.goto("/?view=flow&month=2026-12");
    await expect(total(page)).toHaveText("$150");
    const dates = page.getByRole("button", { name: /^Dates/ });
    await dates.click();
    await page.getByLabel("From").fill("2026-11-01");
    await page.getByLabel("To", { exact: true }).fill("2026-12-10");
    await page.getByRole("button", { name: "Show these dates" }).click();
    await expect(total(page)).toHaveText("$180");
    await expect(dates).toHaveText("Nov 1 to Dec 10, 2026");
    await dates.click();
    await page.getByRole("button", { name: "All of 2026" }).click();
    await expect(total(page)).toHaveText("$237");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("stays inside a kind from month to month, and goes over to the plan", async ({ page }) => {
    await page.goto("/?view=flow&range=2026-12");
    await page.getByRole("radio", { name: "Categories" }).click();
    await page.locator("main ul").getByRole("button", { name: /Groceries/ }).click();
    await expect(total(page)).toHaveText("$100");
    await page.getByRole("button", { name: "Earlier", exact: true }).click();
    await expect(total(page)).toHaveText("$80");
    await page.getByRole("radio", { name: "Planned" }).click();
    await page.getByRole("button", { name: "Try a sample plan" }).click();
    await expect(page.getByText("You plan to spend")).toBeVisible();
    await expect(page.getByRole("radio", { name: "Categories" })).toBeVisible();
    await page.getByRole("radio", { name: "Bubbles" }).click();
    await expect(page.locator('[data-bubble="Needs"]')).toBeVisible();
  });
});
