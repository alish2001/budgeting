import { test, expect } from "@playwright/test";
import path from "path";
import { clearAppStorage, goToDashboardWithData } from "./helpers";

const SCREENSHOTS_DIR = path.join(__dirname, "__screenshots__");

test.describe("screenshots", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await clearAppStorage(page);
  });

  test("dashboard light mode — default design language", async ({ page }) => {
    await goToDashboardWithData(page);
    await page.waitForTimeout(400);
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, "dashboard-light.png"),
      fullPage: false,
    });
  });

  test("dashboard dark mode — default design language", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await goToDashboardWithData(page);
    await page.waitForTimeout(400);
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, "dashboard-dark.png"),
      fullPage: false,
    });
  });

  test("dashboard Cyberpunk design language", async ({ page }) => {
    await goToDashboardWithData(page);
    // Switch to Cyberpunk via localStorage
    await page.evaluate(() => localStorage.setItem("budget-planner-design-language", "cyberpunk"));
    await page.reload();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(400);
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, "dashboard-cyberpunk.png"),
      fullPage: false,
    });
  });

  test("dashboard Delight design language", async ({ page }) => {
    await goToDashboardWithData(page);
    await page.evaluate(() => localStorage.setItem("budget-planner-design-language", "delight"));
    await page.reload();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(400);
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, "dashboard-delight.png"),
      fullPage: false,
    });
  });

  test("delete-category dialog screenshot", async ({ page }) => {
    await goToDashboardWithData(page);

    // Open delete dialog for Needs
    await page.getByRole("button", { name: /needs options/i }).click();
    const deleteItem = page.getByRole("menuitem", { name: /delete category/i });
    await expect(deleteItem).toBeVisible({ timeout: 3000 });
    await deleteItem.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 3000 });
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, "delete-category-dialog.png"),
      fullPage: false,
    });
  });

  test("Unassigned lane visible during drag", async ({ page }) => {
    await goToDashboardWithData(page);

    await page.getByRole("button", { name: /edit rent/i }).hover();
    const gripHandle = page.getByRole("button", { name: /drag rent/i });
    await expect(gripHandle).toBeVisible({ timeout: 5000 });
    const handleBox = await gripHandle.boundingBox();
    if (!handleBox) return;

    const startX = handleBox.x + handleBox.width / 2;
    const startY = handleBox.y + handleBox.height / 2;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 10, startY + 1, { steps: 3 });
    await page.waitForTimeout(300);

    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, "unassigned-lane-during-drag.png"),
      fullPage: false,
    });

    await page.mouse.up();
  });

  test("command palette open showing category options", async ({ page }) => {
    await goToDashboardWithData(page);

    // Open command palette
    await page.keyboard.press("Meta+k");
    await page.waitForTimeout(400);

    const cmdPalette = page.getByRole("dialog").filter({ hasText: /add|category|move|search/i });
    await expect(cmdPalette).toBeVisible({ timeout: 3000 });

    // Type "category" to filter to category commands
    await page.keyboard.type("category");
    await page.waitForTimeout(300);

    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, "command-palette-category.png"),
      fullPage: false,
    });

    await page.keyboard.press("Escape");
  });
});

for (const { name, options } of [
  { name: "lab-desktop", options: { viewport: { width: 1280, height: 1560 } } },
  {
    name: "lab-phone",
    options: {
      viewport: { width: 390, height: 1900 },
      hasTouch: true,
      isMobile: true,
      colorScheme: "dark" as const,
    },
  },
]) {
  test.describe(name, () => {
    test.use({ ...options, deviceScaleFactor: 2 });

    test("the Lab with a car and a mattress on finance", async ({ page }) => {
      await page.goto("/");
      await clearAppStorage(page);
      await page.evaluate(() => localStorage.setItem("oversight-tour-seen", "true"));
      await page.goto("/?view=lab");
      await page.getByRole("button", { name: "Try a sample plan" }).click();
      await page.waitForTimeout(400);
      const flow = page.getByRole("dialog");
      const next = async (label = "Next", shot?: string) => {
        if (shot && name === "lab-phone") {
          await page.waitForTimeout(1300);
          await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}-${shot}.png`) });
        }
        await flow.getByRole("button", { name: label, exact: true }).click();
      };
      const tall = page.viewportSize()!;
      await page.setViewportSize({ width: tall.width, height: 844 });
      await page.waitForTimeout(1800);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}-start.png`) });
      await page.getByRole("button", { name: "Simulate it" }).click();
      await flow.getByLabel("Name").fill("New car");
      await next();
      await flow.getByLabel("Amount").fill("35000");
      await next();
      await flow.getByRole("button", { name: /finance it/i }).click();
      await next("Next", "loan");
      await next("See what happens");
      await next("Save to Lab");
      await expect(flow).toHaveCount(0);
      await page.getByRole("button", { name: "Try something else" }).click();
      await page.getByRole("menuitem", { name: "Buy something" }).click();
      await flow.getByLabel("Name").pressSequentially("Eight Sleep");
      await next("Next", "name");
      await flow.getByLabel("Amount").pressSequentially("4500");
      await next("Next", "amount");
      await page.waitForTimeout(1300);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}-paths.png`) });
      await flow.getByRole("button", { name: /finance it/i }).click();
      await next();
      await next("See what happens", "when");
      await next("Save to Lab", "result");
      await expect(flow).toHaveCount(0);
      await page.setViewportSize(tall);
      await page.getByLabel("Net worth today").fill("42000");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expect(page.getByRole("status").filter({ hasText: "Opened the sample" })).toHaveCount(0, { timeout: 10000 });
      await page.waitForTimeout(600);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}.png`) });
    });
  });
}
