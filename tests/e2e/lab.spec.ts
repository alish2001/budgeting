import { test, expect, type Page } from "@playwright/test";
import { clearAppStorage, goToDashboardWithData } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await clearAppStorage(page);
  await goToDashboardWithData(page);
});

const headline = (page: Page) => page.locator("main .display-number .sr-only");
const figure = (page: Page, label: string) =>
  page.locator("dl > div").filter({ hasText: label }).locator("dd");

/** The plan keeps $3,000 a month. No inflation, so the sums are easy to follow. */
async function openLab(page: Page) {
  await page.keyboard.press("3");
  await page.getByLabel("Yearly inflation").fill("0");
  await page.getByLabel("Yearly inflation").blur();
  await page.keyboard.press("4");
  await expect(page).toHaveURL(/view=lab/);
}

async function add(page: Page, name: RegExp) {
  await page.getByRole("main").getByRole("button", { name }).click();
}

test("try a purchase, finance it, and find it after a reload", async ({ page }) => {
  await openLab(page);
  await add(page, /buy something/i);
  await page.getByLabel("Name").fill("Eight Sleep");
  await page.getByLabel("Price").fill("4000+800");
  await page.getByLabel("Yearly return").fill("0");
  await expect(headline(page)).toHaveText("$4,800");
  await expect(page.getByText("behind", { exact: true })).toBeVisible();

  await page.getByLabel("Price").click();
  await page.getByRole("radio", { name: "Finance it" }).click();
  await page.getByLabel("Interest rate").fill("0");
  await expect(figure(page, "Loan payment")).toHaveText("$400/mo");
  await expect(figure(page, "Left over each month")).toContainText("$2,600");
  await page.getByRole("button", { name: "Done" }).click();

  const row = page.getByRole("button", { name: /edit eight sleep: \$400\/mo/i });
  await expect(row).toBeFocused();
  await page.reload();
  await expect(row).toBeVisible();
  await expect(headline(page)).toHaveText("$4,800");
});

test("opportunity cost shows what the money could have earned", async ({ page }) => {
  await openLab(page);
  await add(page, /buy something/i);
  await page.getByLabel("Price").fill("10000");
  await page.getByLabel("Yearly return").fill("5");
  // 119 months of growth at 5% a year on $10,000
  await expect(figure(page, "Opportunity cost")).toHaveText("$6,402");
});

test("edit, switch off, remove and undo a pay cut; the plan stays as it was", async ({ page }) => {
  await openLab(page);
  await add(page, /change in pay/i);
  await expect(page.getByLabel("Per month")).toHaveValue("$500");
  await page.getByLabel("Per month").fill("250");
  await page.keyboard.press("Enter");
  const row = page.getByRole("button", { name: /edit pay cut: −\$250\/mo/i });
  await row.click();
  await page.getByLabel("Per month").fill("900");
  await expect(figure(page, "Left over each month")).toContainText("$2,100");
  await page.keyboard.press("Escape");
  await expect(row).toBeVisible();

  await page.getByRole("checkbox", { name: "Include Pay cut" }).uncheck();
  await expect(headline(page)).toHaveText("$0");
  await page.getByRole("checkbox", { name: "Include Pay cut" }).check();

  await row.click();
  await page.getByRole("button", { name: "Remove Pay cut" }).click();
  await expect(page.getByRole("heading", { name: "What if…" })).toBeVisible();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();

  await page.keyboard.press("1");
  await expect(headline(page)).toHaveText("$2,000");
});

test("a home shows its mortgage, year by year", async ({ page }) => {
  await openLab(page);
  await add(page, /buy a home/i);
  // The plan's own rent is what buying would save
  await expect(page.getByLabel("Rent saved a month")).toHaveValue("$2,000");
  await page.getByLabel("Amortization").selectOption({ label: "20 years" });
  await page.getByText("New home: payoff schedule").click();
  await expect(page.getByRole("row")).toHaveCount(21);
  await expect(page.getByRole("row").last()).toContainText("$0");
});

test("cancelling something new leaves nothing behind", async ({ page }) => {
  await openLab(page);
  await add(page, /new monthly cost/i);
  await page.getByLabel("Name").fill("Daycare");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /buy a car/i })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /buy a car/i })).toBeVisible();
});

test("a backup brings its scenarios back", async ({ page }) => {
  await openLab(page);
  await add(page, /buy a car/i);
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "More", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /download backup/i }).click();
  const file = await (await download).path();

  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /clear plan/i }).click();
  await expect(page.getByRole("button", { name: /edit new car/i })).toHaveCount(0);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /import/i }).click();
  await page.getByLabel("Backup file").setInputFiles(file);
  await expect(page.getByRole("button", { name: /edit new car/i })).toBeVisible();
});

test.describe("phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test("a new scenario comes into view and nothing overflows", async ({ page }) => {
    await page.getByRole("navigation").getByRole("radio", { name: "Lab" }).tap();
    await page.getByRole("button", { name: /buy a home/i }).tap();
    await expect(page.getByLabel("Price")).toBeInViewport();
    const overflow = await page.evaluate(
      (width) => document.documentElement.scrollWidth - width,
      page.viewportSize()!.width,
    );
    expect(overflow).toBe(0);
  });
});
