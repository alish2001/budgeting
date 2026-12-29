import { test, expect, type Page } from "@playwright/test";
import { clearAppStorage, goToDashboardWithData, scrollGridIntoView } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await clearAppStorage(page);
  await goToDashboardWithData(page);
});

/** Mouse-drag from one point to another (PointerSensor needs >5px to engage). */
async function dragBetween(
  page: Page,
  from: { x: number; y: number; width: number; height: number },
  to: { x: number; y: number; width: number; height: number },
) {
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  await page.waitForTimeout(300);
}

/** Add a subcategory through a category's kebab menu. */
async function addSubcategory(page: Page, parentName: string, name: string) {
  await page
    .getByRole("button", { name: new RegExp(`${parentName} options`, "i") })
    .first()
    .click();
  await page.getByRole("menuitem", { name: /add subcategory/i }).click();
  const input = page.getByLabel(/new subcategory name/i);
  await expect(input).toBeVisible({ timeout: 3000 });
  await input.fill(name);
  await input.press("Enter");
}

test.describe("category management", () => {
  test("add category via Add-category card", async ({ page }) => {
    // Find and click the Add category card / button
    const addCard = page.getByRole("button", { name: /add category/i });
    await expect(addCard).toBeVisible({ timeout: 5000 });
    await addCard.click();

    // A new category card should appear (it shows New Category or similar)
    await page.waitForTimeout(300);
    // Look for a new category card heading (may say "New Category" or be an input)
    const newCatName = page.getByText(/new category/i);
    const nameInput = page.getByLabel(/category name/i);
    await expect(newCatName.or(nameInput)).toBeVisible({ timeout: 5000 });
  });

  test("rename a category from its menu", async ({ page }) => {
    await page.getByRole("button", { name: "Needs options" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();

    // The rename input should appear
    const input = page.getByLabel(/category name/i);
    await expect(input).toBeVisible({ timeout: 3000 });
    await input.fill("Housing");

    // Press Enter to confirm
    await input.press("Enter");
    await page.waitForTimeout(300);

    // The card should now show "Housing"
    await expect(page.getByText("Housing").first()).toBeVisible({ timeout: 3000 });
  });

  test("set category target by clicking target badge", async ({ page }) => {
    // Targets are off until someone asks for them
    await expect(page.getByRole("button", { name: /edit target percentage/i })).toHaveCount(0);
    await page.keyboard.press("t");
    await page.getByRole("switch", { name: "Use targets" }).click();
    await expect(page.getByRole("slider", { name: "Needs target percentage" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();

    // Click the target badge on Needs (shows "Target 50%")
    const targetBadge = page.getByRole("button", { name: /edit target percentage/i }).first();
    await expect(targetBadge).toBeVisible({ timeout: 5000 });
    await targetBadge.click();

    // The spinbutton that appeared 
    const input = page.getByRole("textbox", { name: /target percentage/i });
    await expect(input).toBeVisible({ timeout: 3000 });
    await input.fill("60");
    await input.press("Enter");
    await page.waitForTimeout(300);

    // Badge should now show 60%
    await expect(page.getByText(/target 60%/i).first()).toBeVisible({ timeout: 3000 });

    // And off again, for good, without losing the numbers
    await page.keyboard.press("t");
    await page.getByRole("switch", { name: "Use targets" }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText(/target 60%/i)).toHaveCount(0);
    await page.waitForTimeout(500);
    await page.reload();
    await expect(page.getByRole("region", { name: "Needs" })).toBeVisible();
    await expect(page.getByText(/target 60%/i)).toHaveCount(0);
  });

  test("delete category — keep items as Unassigned", async ({ page }) => {
    // Open the options menu for Needs
    const menu = page.getByRole("button", { name: /needs options/i });
    await expect(menu).toBeVisible({ timeout: 5000 });
    await menu.click();

    // Click Delete category
    const deleteItem = page.getByRole("menuitem", { name: /delete category/i });
    await expect(deleteItem).toBeVisible({ timeout: 3000 });
    await deleteItem.click();

    // Dialog appears — confirm with "Keep as Unassigned" (default)
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 3000 });
    await expect(dialog).toContainText(/delete/i);

    // Find the keep button and click it
    const keepBtn = dialog.getByRole("button", { name: /keep|unassigned/i });
    await expect(keepBtn).toBeVisible({ timeout: 3000 });
    await keepBtn.click();
    await page.waitForTimeout(300);

    // Needs card should be gone
    const needsCards = page.getByRole("button", { name: "Needs", exact: true, expanded: true });
    await expect(needsCards).toHaveCount(0, { timeout: 3000 });

    // Rent item should be in Unassigned lane
    await expect(page.getByRole("button", { name: /edit rent/i })).toBeVisible({ timeout: 3000 });
  });

  test("delete category — delete items", async ({ page }) => {
    // Open options for Needs
    await page.getByRole("button", { name: /needs options/i }).click();
    await page.getByRole("menuitem", { name: /delete category/i }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 3000 });

    // Click "Delete category and its items" button
    const deleteItemsBtn = dialog.getByRole("button", { name: /delete category and its items/i });
    await expect(deleteItemsBtn).toBeVisible({ timeout: 3000 });
    await deleteItemsBtn.click();
    await page.waitForTimeout(300);

    // Both Needs card and Rent item should be gone
    await expect(page.getByRole("button", { name: "Needs", exact: true })).toHaveCount(0);
    // Rent item gone too
    const rentItems = page.getByRole("button", { name: /edit rent/i });
    await expect(rentItems).toHaveCount(0, { timeout: 3000 });
  });

  test("delete a parent — promote subcategories up a level", async ({ page }) => {
    await addSubcategory(page, "needs", "Housing");
    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });

    await page.getByRole("button", { name: /needs options/i }).click();
    await page.getByRole("menuitem", { name: /delete category/i }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 3000 });
    // Promote is the pre-selected default
    await expect(dialog.getByRole("radio", { name: /promote subcategories/i })).toBeVisible();
    await dialog.getByRole("button", { name: /keep|unassigned/i }).click();
    await page.waitForTimeout(300);

    // Needs is gone; Housing is promoted to a top-level grid card
    await expect(page.getByRole("button", { name: "Needs", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });
    await expect(page.getByRole("button", { name: /drag housing category/i })).toHaveCount(1);
    // Needs' own item landed in Unassigned
    await expect(page.getByRole("button", { name: /edit rent/i })).toBeVisible();
  });

  test("delete a parent — delete the whole subtree", async ({ page }) => {
    await addSubcategory(page, "needs", "Housing");
    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });

    await page.getByRole("button", { name: /needs options/i }).click();
    await page.getByRole("menuitem", { name: /delete category/i }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 3000 });
    await dialog.getByRole("radio", { name: /delete the whole subtree/i }).click();
    await dialog.getByRole("button", { name: /delete category and its items/i }).click();
    await page.waitForTimeout(300);

    // Needs, Housing, and the Rent item are all gone
    await expect(page.getByRole("button", { name: "Needs", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Housing", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /edit rent/i })).toHaveCount(0);
  });

  test("reorder categories via Move earlier/later in dropdown menu", async ({ page }) => {
    // The initial order is Needs (0), Wants (1), Savings (2)
    // Move Wants earlier → should become first. Only in one's own order; by
    // default the largest comes first.
    await page.getByRole("button", { name: "Sort: Largest first" }).click();
    await page.getByRole("menuitemradio", { name: "My order" }).click();
    const wantsMenu = page.getByRole("button", { name: /wants options/i });
    await expect(wantsMenu).toBeVisible({ timeout: 5000 });
    await wantsMenu.click();

    const moveLeft = page.getByRole("menuitem", { name: /move earlier/i });
    await expect(moveLeft).toBeVisible({ timeout: 3000 });
    await moveLeft.click();
    await page.waitForTimeout(300);

    const names = await page.locator("section[id^=category-] h2").allInnerTexts();
    expect(names).toEqual(["Wants", "Needs", "Savings"]);
  });
});

test.describe("subcategories", () => {
  test("add subcategory via card menu renders a card-within-card, not a new grid card", async ({ page }) => {
    await addSubcategory(page, "needs", "Housing");

    // The collapsible mini-card header is unique to subcategory cards
    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });
    // And it is draggable like an item
    await expect(page.getByRole("button", { name: /drag housing subcategory/i })).toBeVisible();
  });

  test("dragging a subcategory card into another category re-parents its subtree", async ({ page }) => {
    await addSubcategory(page, "needs", "Housing");
    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });

    // Give Housing an item so we can verify the subtree travels with it
    await page.getByLabel("Add to Housing").fill("Hydro 500");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);

    await scrollGridIntoView(page);
    const handle = page.getByRole("button", { name: /drag housing subcategory/i });
    const handleBox = await handle.boundingBox();
    // The Wants card title sits inside the Wants drop zone
    const wantsTitle = page.getByRole("button", { name: "Wants", exact: true, expanded: true });
    const wantsBox = await wantsTitle.boundingBox();
    expect(handleBox).not.toBeNull();
    expect(wantsBox).not.toBeNull();
    if (!handleBox || !wantsBox) return;

    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      wantsBox.x + wantsBox.width / 2,
      wantsBox.y + wantsBox.height / 2,
      { steps: 10 },
    );
    await page.waitForTimeout(200);
    await page.mouse.up();
    await page.waitForTimeout(300);

    // Housing (and its Hydro item) now lives inside the Wants card
    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });
    await expect(page.getByText("Hydro").first()).toBeVisible();
    // Wants rolls up Housing's subtree: $500
    await expect(page.getByRole("region", { name: "Wants" }).locator("header").first()).toContainText("$500");
    // Needs is back to its own $2,000 with no rollup line
    await expect(page.getByText("$2,000").first()).toBeVisible();
  });

  test("items in a subcategory roll up into the parent card total", async ({ page }) => {
    await addSubcategory(page, "needs", "Housing");
    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });

    // Add an item inside the subcategory
    await page.getByLabel("Add to Housing").fill("Hydro 500");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);

    // Needs header rolls up 2000 (Rent) + 500 (Hydro)
    await expect(page.getByText("$2,500").first()).toBeVisible({ timeout: 3000 });
    await expect(page.getByRole("region", { name: "Housing" }).locator("header")).toContainText("$500");
  });

  test("move a category under another via the command palette", async ({ page }) => {
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog");
    await expect(palette).toBeVisible({ timeout: 3000 });

    await palette.getByPlaceholder(/type a command/i).fill("move category");
    await palette.getByRole("option", { name: /move category/i }).click();

    // Pick Wants as the category to move
    await palette.getByRole("option", { name: /^wants$/i }).click();

    // Cycle-invalid destinations (Wants itself) are absent
    await expect(palette.getByRole("option", { name: /^wants$/i })).toHaveCount(0);

    // Move it under Needs
    await palette.getByRole("option", { name: /^needs$/i }).click();
    await page.waitForTimeout(300);

    // Wants now renders as a collapsible section inside the Needs card
    await expect(page.getByRole("button", { name: "Wants", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });
  });

  test("drag a top-level category card into another to nest it", async ({ page }) => {
    const handle = page.getByRole("button", { name: /drag wants category/i });
    await expect(handle).toBeVisible({ timeout: 5000 });
    await scrollGridIntoView(page);
    const handleBox = await handle.boundingBox();
    const needsTitle = page.getByRole("button", { name: "Needs", exact: true, expanded: true });
    const needsBox = await needsTitle.boundingBox();
    expect(handleBox).not.toBeNull();
    expect(needsBox).not.toBeNull();
    if (!handleBox || !needsBox) return;

    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(needsBox.x + needsBox.width / 2, needsBox.y + needsBox.height / 2, { steps: 10 });
    await page.waitForTimeout(200);
    await page.mouse.up();
    await page.waitForTimeout(300);

    // Wants is now a subcategory card inside Needs
    await expect(page.getByRole("button", { name: "Wants", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });
    await expect(page.getByRole("button", { name: /drag wants subcategory/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /drag wants category/i })).toHaveCount(0);
  });

  test("drag a subcategory out into the wild to make it a top-level card", async ({ page }) => {
    await addSubcategory(page, "needs", "Housing");
    await scrollGridIntoView(page);
    const handle = page.getByRole("button", { name: /drag housing subcategory/i });
    await expect(handle).toBeVisible({ timeout: 3000 });
    const handleBox = await handle.boundingBox();
    expect(handleBox).not.toBeNull();
    if (!handleBox) return;

    // Start the drag; the top-level drop zone card appears once it activates
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox.x + handleBox.width / 2 + 12, handleBox.y + handleBox.height / 2 + 2, { steps: 3 });

    const dropZone = page.getByText(/drop here to make it a top-level category/i);
    await expect(dropZone).toBeVisible({ timeout: 3000 });
    const zoneBox = await dropZone.boundingBox();
    expect(zoneBox).not.toBeNull();
    if (!zoneBox) return;

    await page.mouse.move(zoneBox.x + zoneBox.width / 2, zoneBox.y + zoneBox.height / 2, { steps: 10 });
    await page.waitForTimeout(200);
    await page.mouse.up();
    await page.waitForTimeout(300);

    // Housing is now a top-level section of its own
    await expect(page.getByRole("button", { name: /drag housing category/i })).toBeVisible({ timeout: 3000 });
    await expect(page.getByRole("button", { name: /drag housing subcategory/i })).toHaveCount(0);
  });

  test("drops inside a parent's own area target the parent, not its subcategory", async ({ page }) => {
    await addSubcategory(page, "needs", "Housing");
    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });

    const rentHandle = page.getByRole("button", { name: /drag rent/i });
    await scrollGridIntoView(page);

    // Drop Rent onto the Needs card's own footer area — inside the parent
    // card but outside the Housing sub-card. It must stay a direct item of
    // Needs (previously the drop snapped to the nearest subcategory).
    const needsFooter = page.getByLabel("Add to Needs");
    let from = await rentHandle.boundingBox();
    let to = await needsFooter.boundingBox();
    expect(from).not.toBeNull();
    expect(to).not.toBeNull();
    if (!from || !to) return;
    await dragBetween(page, from, to);

    // Housing is still empty
    const housing = page.getByRole("region", { name: "Housing" });
    await expect(housing.getByRole("button", { name: /edit rent/i })).toHaveCount(0);

    // Dropping onto the Housing card itself moves Rent into Housing.
    const housingHeader = page.getByRole("button", { name: "Housing", exact: true, expanded: true });
    from = await rentHandle.boundingBox();
    to = await housingHeader.boundingBox();
    expect(from).not.toBeNull();
    expect(to).not.toBeNull();
    if (!from || !to) return;
    await dragBetween(page, from, to);

    await expect(housing.getByRole("button", { name: /edit rent/i })).toBeVisible({ timeout: 3000 });
  });

  test("palette pick lists show hierarchical path labels", async ({ page }) => {
    await addSubcategory(page, "needs", "Housing");
    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });

    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog");
    await expect(palette).toBeVisible({ timeout: 3000 });

    await palette.getByPlaceholder(/type a command/i).fill("rename category");
    await palette.getByRole("option", { name: /rename category/i }).click();

    await expect(palette.getByRole("option", { name: /needs › housing/i })).toBeVisible({ timeout: 3000 });

    // Searching by the parent's name matches the child row too
    await palette.getByPlaceholder(/choose a category to rename/i).fill("needs housing");
    await expect(palette.getByRole("option", { name: /needs › housing/i })).toBeVisible();
  });

  test("hierarchy survives a page reload", async ({ page }) => {
    await addSubcategory(page, "needs", "Housing");
    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 3000 });

    // Persistence is debounced; give it a moment before reloading
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("button", { name: "Housing", exact: true, expanded: true })).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole("button", { name: "Needs", exact: true, expanded: true })).toBeVisible();
  });
});
