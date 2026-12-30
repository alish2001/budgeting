import { test, expect, type Page } from "@playwright/test";
import { clearAppStorage, goToDashboardWithData } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await clearAppStorage(page);
  await goToDashboardWithData(page);
});

/** The big figure at the top of the current view, as a screen reader gets it. */
const headline = (page: Page) => page.locator("main .display-number .sr-only");

test.describe("calculator", () => {
  test("totals follow the amount as it is typed", async ({ page }) => {
    await expect(headline(page)).toHaveText("$2,000");
    await page.getByRole("button", { name: /edit rent/i }).click();
    await page.getByLabel("Per month").fill("24000/yr + 100*2");
    await page.getByLabel("Per month").fill("2000+350");
    await expect(headline(page)).toHaveText("$2,350");
  });

  test("escape puts an edit back; undo reverts it in one step", async ({ page }) => {
    const row = page.getByRole("button", { name: /edit rent/i });
    await row.click();
    await page.getByLabel("Per month").fill("9000");
    await expect(headline(page)).toHaveText("$9,000");
    await page.keyboard.press("Escape");
    await expect(headline(page)).toHaveText("$2,000");

    await row.click();
    await page.getByLabel("Per month").fill("");
    await page.getByLabel("Per month").pressSequentially("1234");
    await page.keyboard.press("Enter");
    await expect(row).toBeFocused();
    await expect(headline(page)).toHaveText("$1,234");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(headline(page)).toHaveText("$2,000");
  });

  test("a row reopened while it is still closing starts fresh and stays open", async ({ page }) => {
    const row = page.getByRole("button", { name: /edit rent/i });
    const amount = page.getByLabel("Per month");
    await row.click();
    await amount.fill("9000");
    // Both in the same frame, well inside the closing animation
    await page.evaluate(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await new Promise(requestAnimationFrame);
      document.querySelector<HTMLElement>('[data-row-id][aria-label^="Edit Rent"]')?.click();
    });
    await page.waitForTimeout(500);
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue("2000");
  });

  test("asks for an amount instead of dropping the entry", async ({ page }) => {
    const field = page.getByLabel("Add to Wants");
    await field.fill("Gym");
    await field.press("Enter");
    await expect(page.getByText(/add a monthly amount too/i)).toBeVisible();
    await expect(field).toHaveValue("Gym");
  });

  test("shows a year at a time and keeps it in the address", async ({ page }) => {
    await page.getByRole("radio", { name: "a year" }).click();
    await expect(headline(page)).toHaveText("$24,000");
    await expect(page).toHaveURL(/per=year/);
    await page.reload();
    await expect(headline(page)).toHaveText("$24,000");
  });

  test("command menu does sums and adds items", async ({ page }) => {
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("5000*0.3");
    await expect(page.getByRole("dialog")).toContainText("$1,500");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Phone 60");
    await page.getByRole("option", { name: "Wants" }).click();
    await expect(
      page.getByRole("region", { name: "Wants" }).getByRole("button", { name: /edit phone/i }),
    ).toBeVisible();
  });
});

test.describe("trust", () => {
  test("a removed item can be brought back from the toast", async ({ page }) => {
    const row = page.getByRole("button", { name: /edit rent/i });
    await row.focus();
    await page.keyboard.press("Delete");
    await expect(row).toHaveCount(0);
    await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
    await expect(row).toBeVisible();
  });

  test("clearing the plan can be undone", async ({ page }) => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /clear plan/i }).click();
    await expect(headline(page)).toHaveText("$0");
    await expect(page).toHaveURL("/");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(headline(page)).toHaveText("$2,000");
  });

  test("clearing the plan keeps net worth settings", async ({ page }) => {
    const openFuture = () => page.getByRole("radio", { name: "Future", exact: true }).first().click();
    await openFuture();
    const netWorth = page.getByLabel(/net worth today/i);
    await netWorth.fill("40000");
    await netWorth.press("Enter");
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /clear plan/i }).click();
    // An empty plan has no forecast, so start the next one.
    await page.getByRole("radio", { name: "Plan", exact: true }).first().click();
    const savings = page.getByLabel("Add to Savings");
    await savings.fill("Fund 500");
    await savings.press("Enter");
    await openFuture();
    await expect(netWorth).toHaveValue(/40,?000/);
  });

  test("a downloaded backup restores the plan", async ({ page }) => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: /download backup/i }).click();
    const file = await (await download).path();

    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /clear plan/i }).click();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /import/i }).click();
    await page.getByLabel("Backup file").setInputFiles(file);
    await expect(headline(page)).toHaveText("$2,000");
  });

  test("the forecast counts planned savings", async ({ page }) => {
    const savings = page.getByLabel("Add to Savings");
    await savings.fill("Fund 500");
    await savings.press("Enter");
    await page.getByRole("radio", { name: "Future", exact: true }).first().click();
    await page.getByRole("button", { name: /what this assumes/i }).click();
    await expect(page.getByText("$500/mo")).toBeVisible();
    await page.getByRole("checkbox", { name: /keep what’s left over/i }).uncheck();
    await page.getByLabel("Yearly return").fill("0");
    await page.getByLabel("Yearly inflation").fill("0");
    await page.getByRole("slider", { name: "How far ahead" }).press("Home");
    await page.getByRole("slider", { name: "How far ahead" }).press("PageUp");
    await expect(headline(page)).toHaveText("$6,000");
  });

  test("milestones follow the inflation assumption, and it is remembered", async ({ page }) => {
    const savings = page.getByLabel("Add to Savings");
    await savings.fill("Fund 1500");
    await savings.press("Enter");
    await page.getByRole("radio", { name: "Future", exact: true }).first().click();
    const milestone = page.getByRole("listitem").filter({ hasText: "Work is optional" });
    const inflation = page.getByLabel("Yearly inflation");
    const unfold = async () => {
      await page.getByRole("button", { name: /milestones/i }).click();
      await page.getByRole("button", { name: /what this assumes/i }).click();
    };
    await unfold();
    await expect(inflation).toHaveValue("2.1%");
    const before = await milestone.innerText();
    await inflation.fill("4");
    await inflation.press("Enter");
    await expect(milestone).not.toHaveText(before, { useInnerText: true });
    const after = await milestone.innerText();
    await page.waitForTimeout(600);
    await page.reload();
    await unfold();
    await expect(inflation).toHaveValue("4%");
    await expect(milestone).toHaveText(after, { useInnerText: true });
  });
});

test("dialogs still open after their download fails once", async ({ page }) => {
  const html = await (await page.request.get("/")).text();
  const failed = new Set<string>();
  await page.route("**/_next/static/**/*.js", (route) => {
    const path = new URL(route.request().url()).pathname;
    // Scripts missing from the page itself are the ones loaded later
    if (html.includes(path) || failed.has(path)) return route.continue();
    failed.add(path);
    return route.abort();
  });
  await page.reload();
  await expect(headline(page)).toHaveText("$2,000");
  await page.keyboard.press("n");
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 15000 });
  expect(failed.size).toBeGreaterThan(0);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test("add from the bottom bar without anything overflowing", async ({ page }) => {
    await page.getByRole("button", { name: "Add an item" }).tap();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: "Wants" }).tap();
    await dialog.getByRole("textbox").fill("Dining out 200");
    await page.keyboard.press("Enter");
    await expect(dialog.getByText("Added Dining out $200 to Wants")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(headline(page)).toHaveText("$2,200");

    for (const view of ["Flow", "Future", "Lab", "Plan"]) {
      await page.getByRole("navigation").getByRole("radio", { name: view }).tap();
      if (view === "Lab") await expect(page.getByRole("heading", { name: /what if/i })).toBeVisible();
      else await expect(headline(page)).toBeVisible();
      const overflow = await page.evaluate(
        // Not innerWidth: phones zoom out to fit content that overflows
        (width) => document.documentElement.scrollWidth - width,
        page.viewportSize()!.width,
      );
      expect(overflow).toBe(0);
    }
  });
});
