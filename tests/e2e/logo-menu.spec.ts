import { expect, test, type Page } from "@playwright/test";
import { goToDashboardWithData } from "./helpers";

const menu = (page: Page) => page.getByRole("dialog", { name: "Oversight" });
const logo = (page: Page) => page.getByRole("button", { name: "Oversight menu" });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await goToDashboardWithData(page);
});

test("the logo opens a menu that goes places and lands back in the corner", async ({ page }) => {
  await logo(page).click();
  await menu(page).getByRole("button", { name: /^Future/ }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(page).toHaveURL(/view=future/);
  await expect(logo(page).locator("svg")).toBeVisible();
  await expect(logo(page)).toBeFocused();
});

test("the big ring, the close button and Escape all close it", async ({ page }) => {
  for (const close of [
    () => page.mouse.click(930, 380),
    () => menu(page).getByRole("button", { name: "Close" }).click(),
    () => page.keyboard.press("Escape"),
  ]) {
    await page.keyboard.press("o");
    await expect(menu(page).getByRole("button", { name: /^Lab/ })).toBeVisible();
    await expect(page.locator("[data-wordmark]")).toBeHidden();
    await page.waitForTimeout(700);
    await close();
    await expect(menu(page)).toHaveCount(0);
    await expect(page.locator("[data-wordmark]")).toBeVisible();
  }
});

test("the ring and the name land exactly where the bar keeps them", async ({ page }) => {
  const at = (selector: string) => page.locator(selector).evaluate((element) => element.getBoundingClientRect().toJSON());
  const logoAt = await at("[data-logo] svg");
  const nameAt = await at("[data-wordmark]");
  await logo(page).click();
  await page.waitForTimeout(700);
  await page.keyboard.press("Escape");
  const landed = await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    const ring = document.querySelector("[role=dialog] canvas")!;
    const flights = document.getAnimations().filter((animation) => animation instanceof Animation && !(animation instanceof CSSTransition));
    for (const flight of flights) {
      flight.pause();
      flight.currentTime = 619.9;
    }
    const { left, top, width } = ring.getBoundingClientRect();
    return { left, top, width, name: document.querySelector("[role=dialog] h2")!.getBoundingClientRect().left };
  });
  expect(landed.width * 0.88).toBeCloseTo(logoAt.width, 0);
  expect(landed.left + landed.width / 2).toBeCloseTo(logoAt.left + logoAt.width / 2, 0);
  expect(landed.top + landed.width / 2).toBeCloseTo(logoAt.top + logoAt.height / 2, 0);
  expect(landed.name).toBeCloseTo(nameAt.left, 0);
});
