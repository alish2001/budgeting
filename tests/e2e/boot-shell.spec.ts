import { expect, test, type Page } from "@playwright/test";
import { deflate } from "pako";

const SCRIPTS = "**/_next/static/**/*.js";
const LABELS = ["You spend", "Spending", "a month", "a year", "Coming in", "Saving", "Left over"];

const code = Buffer.from(
  deflate(
    JSON.stringify({
      version: 4,
      name: "Shared one",
      income: [{ label: "Pay", amount: 5000 }],
      categories: [{ name: "Needs", targetPercentage: 50, items: [{ label: "Rent", amount: 1800 }] }],
    }),
  ),
).toString("base64url");

const screens = [
  { name: "a first visit", url: "/", hasPlan: false },
  { name: "a stored plan", url: "/", hasPlan: true },
  { name: "the flow view by year", url: "/?view=flow&per=year", hasPlan: true },
  { name: "a shared plan", url: `/#budget=${code}`, hasPlan: true },
];

/** Opens the page with the app's scripts blocked, so only the outline is there. */
async function openOutline(page: Page, url: string) {
  await page.goto("about:blank");
  await page.route(SCRIPTS, (route) => route.abort());
  await page.goto(url);
}

async function storePlan(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Try a sample plan" }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("oversight-current-plan-v3")))
    .toContain("Sample plan");
}

/** Where each label sits. Only heights: columns widen to fit the real amounts. */
function labelTops(page: Page) {
  return page.evaluate((labels) => {
    const tops: Record<string, number> = {};
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent?.trim() ?? "";
      const range = document.createRange();
      range.selectNode(walker.currentNode);
      const box = range.getBoundingClientRect();
      if (labels.includes(text) && box.width > 2 && !(text in tops)) tops[text] = box.top;
    }
    return tops;
  }, LABELS);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
});

for (const { name, url, hasPlan } of screens) {
  test(`the outline lines up with ${name}`, async ({ page }) => {
    if (hasPlan) await storePlan(page);
    await openOutline(page, url);
    await expect(page.locator(".boot-shell")).toBeVisible();
    const outline = await labelTops(page);
    expect(Object.keys(outline)).toHaveLength(6);

    await page.unroute(SCRIPTS);
    await page.goto("about:blank");
    await page.goto(url);
    await expect(page.locator("number-flow-react").first()).toBeVisible();
    await expect(page.locator(".boot-shell")).toHaveCount(0);
    await expect(async () => {
      const app = await labelTops(page);
      for (const [label, top] of Object.entries(outline)) {
        expect(Math.abs(app[label] - top), label).toBeLessThanOrEqual(1);
      }
    }).toPass({ timeout: 3000 });
  });
}

test("the outline never shows the wrong screen", async ({ page }) => {
  await openOutline(page, `/#budget=${code}`);
  await expect(page.getByText("Spending", { exact: true })).toBeVisible();
  await expect(page.getByText("You spend")).toBeHidden();
  await expect(page.getByText("Type a name and an amount below")).toBeHidden();

  for (const view of ["future", "lab"]) {
    await openOutline(page, `/?view=${view}`);
    await expect(page.getByText("You spend")).toBeHidden();
  }
});

test("the outline offers nothing to press", async ({ page }) => {
  await openOutline(page, "/");
  await expect(page.getByRole("status")).toHaveText("Loading…");
  await expect(page.locator(".boot-shell").locator("a, button, input, [tabindex]")).toHaveCount(0);
});

test("unreadable storage still gets an outline", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("oversight-current-plan-v3", "{broken"));
  await openOutline(page, "/");
  await expect(page.getByText("You spend")).toBeVisible();
});

test("the app takes over without an error", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await storePlan(page);
  await page.goto("/?view=flow&per=year");
  await expect(page.getByRole("radio", { name: "a year" })).toBeChecked();
  await expect(page.locator(".boot-shell")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a stored plan opens without an empty one appearing first", async ({ page }) => {
  await storePlan(page);
  // Whether an empty plan gets painted depends on timing. That it was built and
  // then taken away again does not, and the removed elements show it.
  await page.addInitScript(() => {
    const removed: string[] = [];
    Object.assign(window, { removed });
    new MutationObserver((records) => {
      for (const { removedNodes } of records) {
        for (const node of removedNodes) removed.push(node.textContent ?? "");
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await expect(page.getByRole("button", { name: /^Edit Groceries/ })).toBeVisible();
  const removed = await page.evaluate(() => (window as unknown as { removed: string[] }).removed);
  expect(removed.some((text) => text.includes("Loading…")), "the outline was replaced").toBe(true);
  expect(removed.filter((text) => text.includes("Try a sample plan"))).toEqual([]);
});
