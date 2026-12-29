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
  await page.goto("/?view=explore");
  await page.getByLabel("Tagged spending file").setInputFiles({
    name: "oversight-spending.json",
    mimeType: "application/json",
    buffer: Buffer.from(FILE),
  });
  await expect(total(page)).toHaveText("$200");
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
  await expect(page.locator('[data-bubble="Food"]')).toBeVisible();
  await page.getByRole("button", { name: "Use my own" }).click();
  await expect(page.getByRole("button", { name: "Copy instructions" })).toBeVisible();
});

test("reads a file, keeps it, and never puts it in the address", async ({ page }) => {
  await openWithFile(page);
  await page.reload();
  await expect(total(page)).toHaveText("$200");
  await page.locator('[data-bubble="Food"]').click();
  await expect(total(page)).toHaveText("$150");
  expect(page.url()).toMatch(/\/\?view=explore$/);
  await page.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Put back what I removed" }).click();
  await expect(total(page)).toHaveText("$150");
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
  await page.goto("/?view=explore");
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
