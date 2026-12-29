import { test, expect } from "@playwright/test";
import { clearAppStorage, goToDashboardWithData } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await clearAppStorage(page);
  await goToDashboardWithData(page);
});

test("income stays on one line however long the spending gets", async ({ page }) => {
  const income = page.getByRole("region", { name: "Income" });
  const before = (await income.boundingBox())!.height;
  for (const entry of ["Hydro 50", "Internet 75", "Phone 60", "Gas 100"]) {
    await page.getByLabel("Add to Needs").fill(entry);
    await page.getByLabel("Add to Needs").press("Enter");
  }
  await expect(page.getByRole("button", { name: /^Edit Gas/ })).toBeVisible();
  expect((await income.boundingBox())!.height).toBe(before);
  expect(before).toBeLessThan(80);

  // One column, amounts in line at every level
  const right = async (name: RegExp) => {
    const box = (await page.getByRole("button", { name }).boundingBox())!;
    return box.x + box.width;
  };
  expect(await right(/^Edit Hydro/)).toBe(await right(/^Edit Rent/));
});

test("an income source opens for editing and closes again", async ({ page }) => {
  await page.getByRole("button", { name: /^Edit Salary/ }).click();
  const amount = page.getByLabel("Per month");
  await amount.fill("6000");
  await amount.press("Enter");
  await expect(amount).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit Salary: $6,000 a month" })).toBeFocused();
});

test("sections fold, say what's inside, and stay folded after a reload", async ({ page }) => {
  const needs = page.getByRole("region", { name: "Needs" });
  await needs.getByRole("button", { name: "Needs", exact: true }).click();
  await expect(needs.getByRole("button", { name: /^Edit Rent/ })).toHaveCount(0);
  await expect(needs.getByText("Rent", { exact: true })).toBeVisible();

  await page.reload();
  await expect(needs.getByRole("button", { name: "Needs", exact: true })).toHaveAttribute("aria-expanded", "false");

  // Choosing it in the breakdown opens it
  await page.getByRole("list", { name: "Breakdown" }).getByRole("button", { name: /Needs/ }).click();
  await expect(needs.getByRole("button", { name: /^Edit Rent/ })).toBeVisible();

  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(page.getByLabel("Add to Wants")).toHaveCount(0);
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(page.getByLabel("Add to Wants")).toBeVisible();
});

test("the largest come first, once a change is done", async ({ page }) => {
  const rows = page.getByRole("region", { name: "Needs" }).getByRole("button", { name: /^Edit / });
  const labels = () =>
    rows.evaluateAll((all) => all.map((row) => row.querySelector("span")!.textContent));
  for (const entry of ["Hydro 50", "Groceries 500"]) {
    await page.getByLabel("Add to Needs").fill(entry);
    await page.getByLabel("Add to Needs").press("Enter");
  }
  await expect.poll(labels).toEqual(["Rent", "Groceries", "Hydro"]);

  // Nothing trades places while an amount is being typed
  await page.getByRole("button", { name: /^Edit Hydro/ }).click();
  await page.getByLabel("Per month").fill("3000");
  await expect.poll(labels).toEqual(["Rent", "Groceries"]);
  const editor = page.getByLabel("Per month");
  const groceries = page.getByRole("button", { name: /^Edit Groceries/ });
  expect((await editor.boundingBox())!.y).toBeGreaterThan((await groceries.boundingBox())!.y);
  await editor.press("Enter");
  await expect.poll(labels).toEqual(["Hydro", "Rent", "Groceries"]);

  await page.getByRole("button", { name: "Sort: Largest first" }).click();
  await page.getByRole("menuitemradio", { name: "My order" }).click();
  await expect.poll(labels).toEqual(["Rent", "Hydro", "Groceries"]);
  await page.reload();
  await expect.poll(labels).toEqual(["Rent", "Hydro", "Groceries"]);
});

test("every drag handle is inside the line it moves", async ({ page }) => {
  await page.getByRole("button", { name: "Needs options" }).click();
  await page.getByRole("menuitem", { name: /add subcategory/i }).click();
  await page.getByLabel("New subcategory name").fill("Housing");
  await page.getByLabel("New subcategory name").press("Enter");
  await page.getByLabel("Add to Housing").fill("Hydro 50");
  await page.getByLabel("Add to Housing").press("Enter");

  const lines = [
    [page.getByRole("button", { name: /^Edit Rent/ }), "Drag Rent"],
    [page.getByRole("button", { name: /^Edit Hydro/ }), "Drag Hydro"],
    [page.locator("header").filter({ hasText: "Housing" }), "Drag Housing subcategory"],
    [page.locator("header").filter({ hasText: "Wants" }), "Drag Wants category"],
  ] as const;
  for (const [line, name] of lines) {
    await line.hover();
    const handle = page.getByRole("button", { name });
    await expect(handle).toHaveCSS("opacity", "1");
    const inner = (await handle.boundingBox())!;
    const outer = (await line.boundingBox())!;
    expect(inner.x).toBeGreaterThanOrEqual(outer.x);
    expect(inner.y).toBeGreaterThanOrEqual(outer.y);
    expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
  }
});

test("a category's icon follows its name until one is picked, along with a color", async ({ page }) => {
  const glyph = (name: string) =>
    page.getByRole("button", { name: `Icon and color of ${name}`, exact: true }).locator("svg");

  // Keeps up with what's typed
  await page.getByRole("button", { name: "Add category" }).click();
  await page.getByLabel("New category name").fill("Pets");
  await expect(page.locator("svg.lucide-paw-print")).toBeVisible();
  await page.getByLabel("New category name").press("Enter");
  await expect(glyph("Pets")).toHaveClass(/lucide-paw-print/);

  await glyph("Pets").click();
  const dialog = page.getByRole("dialog", { name: "Pets" });
  const pick = async (name: string) => {
    const radio = page.getByRole("radio", { name, exact: true });
    await dialog.locator("label").filter({ has: radio }).click();
    await expect(radio).toBeChecked();
  };
  await pick("Star");
  await pick("Leaf");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(glyph("Pets")).toHaveClass(/lucide-star/);
  await expect(glyph("Pets")).toHaveCSS("color", "rgb(111, 158, 46)");

  // Undo takes back one choice at a time
  await page.getByRole("button", { name: /^Undo/ }).first().click();
  await expect(glyph("Pets")).not.toHaveCSS("color", "rgb(111, 158, 46)");
  await expect(glyph("Pets")).toHaveClass(/lucide-star/);

  await page.reload();
  await expect(glyph("Pets")).toHaveClass(/lucide-star/);
  await page.getByRole("button", { name: "Pets options" }).click();
  await page.getByRole("menuitem", { name: "Icon and color…" }).click();
  await dialog.getByRole("button", { name: "Match the name instead" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(glyph("Pets")).toHaveClass(/lucide-paw-print/);
});
