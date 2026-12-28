import { test, expect, type Page } from "@playwright/test";
import { clearAppStorage, goToDashboardWithData, readStorage } from "./helpers";

const headline = (page: Page) => page.locator("main .display-number .sr-only");
const tour = (page: Page) => page.getByRole("group", { name: /^tour/i });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await clearAppStorage(page);
});

test.describe("tour", () => {
  test("greets a new visitor and follows along as they fill in a plan", async ({ page }) => {
    await page.goto("/onboarding"); // old links still land somewhere useful
    await expect(page).toHaveURL("/");
    await expect(tour(page)).toContainText("What do you spend a month?");

    await tour(page).getByRole("button", { name: "Next" }).click();
    await expect(tour(page)).toContainText("Start with what comes in");
    await expect(tour(page).getByRole("button", { name: "Next" })).toBeFocused();

    await page.getByLabel("Add to Income").fill("Salary 5200");
    await page.getByLabel("Add to Income").press("Enter");
    await expect(tour(page)).toContainText("Then what goes out");

    await page.getByLabel("Add to Needs").fill("Rent 1800");
    await page.getByLabel("Add to Needs").press("Enter");
    await expect(headline(page)).toHaveText("$1,800");
    await expect(tour(page)).toContainText("Open a row to change it");

    await page.getByRole("button", { name: /edit rent/i }).click();
    await expect(tour(page)).toContainText("Two more ways to look");
    await page.getByRole("radio", { name: "Flow" }).click();
    await expect(tour(page)).toContainText("Everything, from the keyboard");
    await tour(page).getByRole("button", { name: "Done" }).click();
    await expect(tour(page)).toBeHidden();
  });

  test("skips for good with Escape, and can be taken again", async ({ page }) => {
    await page.goto("/");
    await expect(tour(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tour(page)).toBeHidden();
    await page.reload();
    await expect(page.getByRole("button", { name: "Show me around" })).toBeVisible();
    await page.waitForTimeout(400);
    await expect(tour(page)).toBeHidden();

    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Take the tour" }).click();
    await expect(tour(page)).toBeVisible();
  });

  test("leaves people with a plan alone", async ({ page }) => {
    await goToDashboardWithData(page);
    await expect(headline(page)).toHaveText("$2,000");
    await page.waitForTimeout(400);
    await expect(tour(page)).toBeHidden();
  });
});

test.describe("sample plan", () => {
  test("opens from the first tip and clears when you start your own", async ({ page }) => {
    await page.goto("/");
    await tour(page).getByRole("button", { name: "Try a sample" }).click();
    await expect(page.getByRole("button", { name: /edit rent/i })).toBeVisible();
    await expect(tour(page)).toContainText("Start with what comes in");
    await page.getByRole("button", { name: "Start my own" }).click();
    await expect(headline(page)).toHaveText("$0");
  });

  test("keeps your own plan safe", async ({ page }) => {
    await goToDashboardWithData(page);
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Open a sample plan" }).click();
    await expect(page.getByText("Made-up numbers.")).toBeVisible();
    await page.waitForTimeout(500);
    expect((await readStorage(page)).v3Saved).toContain("Test Budget");

    await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
    await expect(headline(page)).toHaveText("$2,000");
  });
});

test.describe("add sheet above a keyboard", () => {
  test.use({ viewport: { width: 375, height: 620 }, hasTouch: true, isMobile: true });

  // A folding phone: what's left between the address bar and the keyboard.
  for (const visible of [
    { top: 0, height: 265 },
    { top: 90, height: 265 },
  ]) {
    test(`fits ${visible.height}px, page slid ${visible.top}px`, async ({ page }) => {
      await goToDashboardWithData(page);
      await page.getByRole("button", { name: "Add an item" }).tap();
      const sheet = page.getByRole("dialog");
      await expect(sheet).toBeVisible();
      await page.evaluate(({ top, height }) => {
        const viewport = window.visualViewport!;
        Object.defineProperty(viewport, "height", { value: height, configurable: true });
        Object.defineProperty(viewport, "offsetTop", { value: top, configurable: true });
        viewport.dispatchEvent(new Event("resize"));
      }, visible);
      await page.waitForTimeout(400);

      const fits = async (box: { y: number; height: number } | null) => {
        expect(box!.y).toBeGreaterThanOrEqual(visible.top);
        expect(box!.y + box!.height).toBeLessThanOrEqual(visible.top + visible.height + 1);
      };
      await fits(await sheet.boundingBox());
      await fits(await sheet.getByRole("textbox").boundingBox());
      await fits(await sheet.getByRole("radio", { name: "Needs" }).boundingBox());
      expect(await sheet.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
    });
  }
});
