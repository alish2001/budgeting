import { test, expect, type Page } from "@playwright/test";
import { clearAppStorage, goToDashboardWithData } from "./helpers";
import { deflate } from "pako";

// Build a v2-style share code in Node (pako runs fine in the test process)
function buildV2ShareCode(payload: object): string {
  const json = JSON.stringify(payload);
  const compressed = deflate(json);
  return Buffer.from(compressed)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await clearAppStorage(page);
});

/** Open the share dialog and read the code out of it. */
async function getShareCode(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Share" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Use a code instead").click();
  const code = await dialog.getByLabel("Budget code").inputValue();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  return code;
}

const rent = (page: Page) => page.getByRole("button", { name: /edit rent/i });

test.describe("share / import", () => {
  test("share dialog summarises the plan and offers a code", async ({ page }) => {
    await goToDashboardWithData(page);
    await page.getByRole("button", { name: "Share" }).click();
    await expect(page.getByRole("dialog")).toContainText("I spend $2,000 a month.");
    await page.keyboard.press("Escape");
    expect((await getShareCode(page)).length).toBeGreaterThan(10);
  });

  test("copied link keeps the plan out of the part sent to the server", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await goToDashboardWithData(page);
    await page.getByRole("button", { name: "Share" }).click();
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByRole("button", { name: "Link copied" })).toBeVisible();
    const url = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(url.search).toBe("");
    expect(url.hash).toMatch(/^#budget=.{10,}/);
  });

  test("import a v2 legacy share code", async ({ page }) => {
    await goToDashboardWithData(page);
    const code = buildV2ShareCode({
      items: {
        income: [{ label: "Job", amount: 3000 }],
        needs: [{ label: "Mortgage", amount: 1000 }],
        wants: [],
        savings: [],
      },
    });

    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: /import/i }).click();
    const dialog = page.getByRole("dialog");

    await dialog.getByLabel("Share link or code").fill("not a code");
    await expect(dialog.getByText(/isn’t a complete link or code/i)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Import plan" })).toBeDisabled();

    await dialog.getByLabel("Share link or code").fill(code);
    await expect(dialog).toContainText("$3,000");
    await dialog.getByRole("button", { name: "Import plan" }).click();
    await expect(page.getByRole("button", { name: /edit mortgage/i })).toBeVisible();
    await expect(rent(page)).toHaveCount(0);

    // Importing over a plan can be taken back
    await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
    await expect(rent(page)).toBeVisible();
  });

  for (const prefix of ["/#budget=", "/?budget="]) {
    test(`a new visitor can view and copy a plan from ${prefix}`, async ({ page }) => {
      await goToDashboardWithData(page);
      const code = await getShareCode(page);
      await page.goto("about:blank");
      await page.goto("/");
      await clearAppStorage(page);

      await page.goto(prefix + code);
      await expect(page.getByRole("heading", { name: "Test Budget" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Make a copy" })).toBeVisible();

      await page.getByRole("button", { name: "Make a copy" }).click();
      await expect(page).toHaveURL("/");
      await expect(rent(page)).toBeVisible();

      // And it's really theirs
      await page.waitForTimeout(500);
      await page.reload();
      await expect(rent(page)).toBeVisible();
    });
  }

  test("copying a shared plan saves your own first", async ({ page }) => {
    await goToDashboardWithData(page);
    const code = buildV2ShareCode({
      items: { income: [], needs: [{ label: "Mortgage", amount: 1000 }], wants: [], savings: [] },
    });
    await page.goto("about:blank");
    await page.goto(`/#budget=${code}`);
    await page.getByRole("button", { name: "Make a copy" }).click();
    await expect(page.getByRole("button", { name: /edit mortgage/i })).toBeVisible();
    await expect(page.getByRole("banner")).toContainText("Your plan");

    await page.keyboard.press("ControlOrMeta+k");
    await page.getByPlaceholder(/type a command/i).fill("saved plans");
    await page.getByRole("option", { name: /saved plans/i }).click();
    await page.getByRole("button", { name: "Open Test Budget" }).click();
    await expect(rent(page)).toBeVisible();
  });

  test("a cut-off link explains itself", async ({ page }) => {
    await page.goto("about:blank");
    await page.goto("/#budget=eJwabc");
    await expect(page.getByRole("heading", { name: /link is incomplete/i })).toBeVisible();
  });
});
