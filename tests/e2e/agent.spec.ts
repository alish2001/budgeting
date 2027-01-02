import { expect, test, type Page } from "@playwright/test";

/** What an agent does: find a tool on the page and call it. */
const call = (page: Page, name: string, input: object = {}) =>
  page.evaluate(async ([wanted, given]) => {
    const context = document.modelContext!;
    const tool = (await context.getTools()).find((candidate) => candidate.name === wanted);
    if (!tool) return { problem: "no such tool" };
    return JSON.parse(await context.executeTool(tool, given as object)) as Record<string, unknown>;
  }, [name, input] as const);

const names = (page: Page) => page.evaluate(async () => (await document.modelContext?.getTools())?.map(({ name }) => name) ?? []);

async function allow(page: Page, access: "Off" | "Look" | "Change") {
  await page.goto("/?view=settings");
  await page.getByRole("radiogroup", { name: "Your own agent" }).getByRole("radio", { name: access }).click();
  await page.goto("/");
}

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
});

test("offers nothing until it's switched on, and nothing once it's off again", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("main")).toBeVisible();
  expect(await names(page)).toEqual([]);
  await allow(page, "Look");
  await expect.poll(() => names(page)).toContain("look_at_money");
  expect(await names(page)).not.toContain("change_plan");
  const seen = await call(page, "look_at_money");
  expect(seen.screen).toContain("Net worth");
  expect((await call(page, "try_in_lab", { name: "Raise", kind: "monthly change", amount: 400 })).problem).toContain("only lets you look");
  await allow(page, "Off");
  expect(await names(page)).toEqual([]);
});

test("changes nothing without the person's yes", async ({ page }) => {
  await allow(page, "Change");
  await expect.poll(() => names(page)).toContain("change_plan");
  const change = { changes: [{ do: "add", what: "income", name: "Agent pay", amount: 4000 }] };

  const refused = call(page, "change_plan", change);
  const card = page.getByRole("group", { name: "Add Agent pay to your plan?" });
  await expect(card).toContainText("$4,000 a month");
  await expect(page.locator("main").getByText("Agent pay")).toHaveCount(0);
  await card.getByRole("button", { name: "No" }).click();
  expect(await refused).toMatchObject({ cancelled: true });
  await expect(page.locator("main").getByText("Agent pay")).toHaveCount(0);

  const allowed = call(page, "change_plan", change);
  await card.getByRole("button", { name: "Yes" }).click();
  expect(await allowed).toMatchObject({ did: "Added Agent pay" });
  await expect(page.locator("main").getByText("Agent pay")).not.toHaveCount(0);

  // Bad input is explained instead of tried
  expect((await call(page, "change_plan", { changes: [] })).problem).toContain("changes");
});
