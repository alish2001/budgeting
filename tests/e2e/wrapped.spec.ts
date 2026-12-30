import { expect, test, type Page } from "@playwright/test";

const heading = (page: Page) => page.getByRole("heading", { level: 1 });

test.beforeEach(async ({ page }) => {
  await page.goto("/wrapped");
  await expect(heading(page)).toHaveText("Your 2026");
});

test("plays a made-up year from start to picture", async ({ page }) => {
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByText("In 2026 you spent")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(heading(page)).toHaveText("May was the big one");
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Food" }).click();
  await expect(heading(page)).toHaveText("Food");
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Green Basket" }).click();
  await expect(heading(page)).toHaveText("It was Bluebird Coffee");
  await page.keyboard.press("ArrowRight");
  await expect(heading(page)).toHaveText("134 times at Bluebird Coffee");
  await page.keyboard.press("ArrowRight");
  await expect(heading(page)).toHaveText("60 places");
  await page.keyboard.press("ArrowRight");
  await expect(heading(page)).toHaveText("Skyline Air");
  await page.keyboard.press("ArrowRight");
  await expect(heading(page)).toHaveText("A Regular");

  const saving = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save the picture" }).click();
  expect((await saving).suggestedFilename()).toBe("my-year.png");
  await page.getByRole("button", { name: "Again" }).click();
  await expect(heading(page)).toHaveText("Your 2026");
});

test("looking around a scene keeps it from moving on", async ({ page }) => {
  await page.clock.install();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const months = page.getByRole("slider", { name: "Month" });
  await months.focus();
  await page.keyboard.press("ArrowUp");
  await expect(heading(page)).toHaveText("June");
  await page.clock.runFor(15_000);
  await expect(heading(page)).toHaveText("June");
});

test("moves on by itself, unless it's paused", async ({ page }) => {
  await page.clock.install();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Pause" }).click();
  await page.clock.runFor(12_000);
  await expect(page.getByText("In 2026 you spent")).toBeVisible();
  await page.getByRole("button", { name: "Play" }).click();
  await page.clock.runFor(9_000);
  await expect(heading(page)).toHaveText("May was the big one");
});

test("tells your own year from Explore's file, and says why it can't", async ({ page }) => {
  const input = page.getByLabel("Tagged spending file");
  const file = (count: number) => ({
    name: "spending.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        format: "oversight-spending",
        version: 1,
        merchants: [{ name: "Tea House", path: ["Food"] }],
        purchases: Array.from({ length: count }, (_, day) => ({ date: `2026-03-${String(day + 1).padStart(2, "0")}`, amount: 4, merchant: "Tea House" })),
      }),
    ),
  });
  await input.setInputFiles(file(5));
  await expect(page.getByText("too few for a story")).toBeVisible();
  await input.setInputFiles(file(25));
  await expect(page.getByText("25 purchases, and every square is one of them.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("25 purchases, and every square is one of them.")).toBeVisible();
});

test("opens from the bottom of Future and from the palette, and closes back to where it was", async ({ page }) => {
  await page.goto("/?view=future");
  await page.getByRole("link", { name: "Look back on your year" }).click();
  await expect(heading(page)).toHaveText("Your 2026");
  await page.getByRole("link", { name: "Close" }).click();
  await expect(page).toHaveURL(/view=future/);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("option", { name: "Play Your Year" }).click();
  await expect(heading(page)).toHaveText("Your 2026");
});

test("is made of the purchases under Transactions", async ({ page }) => {
  await page.evaluate(() => {
    const transactions = Array.from({ length: 25 }, (_, day) => ({
      id: `made-up-${day}`, date: `2026-03-${String(day + 1).padStart(2, "0")}`, label: "Tea House", amount: 4, category: "Drinks",
    }));
    const pay = { id: "pay", date: "2026-03-05", label: "Payroll", amount: -2000, target: "skip" };
    localStorage.setItem("oversight-spending-v1", JSON.stringify({ transactions: [...transactions, pay], rules: {}, names: {} }));
  });
  await page.reload();
  await expect(page.getByText("25 purchases, and every square is one of them.")).toBeVisible();
  await expect(page.getByText("made up")).toHaveCount(0);
});
