import { expect, test, type Page } from "@playwright/test";

test("the path spans the page when a plan arrives after Future is open", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
  await page.goto("/?view=future");
  await page.getByRole("button", { name: /sample plan/i }).click();
  const path = page.getByRole("slider", { name: "How far ahead" });
  await expect(path).toBeVisible();
  // Share of columns with anything drawn in them: a path squeezed into a line has next to none
  await expect
    .poll(() =>
      path.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
        const { width, height } = canvas;
        const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
        let columns = 0;
        for (let x = 0; x < width; x += 1) {
          for (let y = 0; y < height; y += 1) {
            if (data[(y * width + x) * 4 + 3] > 40) {
              columns += 1;
              break;
            }
          }
        }
        return columns / width;
      }),
    )
    .toBeGreaterThan(0.7);
});

test.describe("time", () => {
  // Tall enough for the path and what's under it, so nothing scrolls between steps
  test.use({ hasTouch: true, viewport: { width: 1280, height: 1000 } });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("oversight-tour-seen", "true"));
    await page.goto("/?view=future");
    await page.getByRole("button", { name: /sample plan/i }).click();
  });

  /** How many months lie between two places on the path. */
  const measureSpan = async (page: Page) => {
    const path = page.getByRole("slider", { name: "How far ahead" });
    const { x, y, width, height } = (await path.boundingBox())!;
    const months: number[] = [];
    for (const share of [0.25, 0.75]) {
      await page.mouse.click(x + width * share, y + height * 0.7);
      months.push(Number(await path.getAttribute("aria-valuenow")));
    }
    return months[1] - months[0];
  };

  test("closes in on the next months and back out", async ({ page }) => {
    const path = page.getByRole("slider", { name: "How far ahead" });
    expect(await measureSpan(page)).toBe(180);
    await page.getByRole("radio", { name: "6M" }).click();
    const close = await measureSpan(page);
    expect(close).toBeGreaterThanOrEqual(2);
    expect(close).toBeLessThanOrEqual(4);
    // Keys carry on past the edge, and time comes along
    await path.press("Home");
    for (let month = 0; month < 9; month += 1) await path.press("ArrowRight");
    await expect(path).toHaveAttribute("aria-valuenow", "9");
    await expect(page.getByRole("radio", { name: "6M" })).not.toBeChecked();
    await page.getByRole("radio", { name: "30Y" }).click();
    expect(await measureSpan(page)).toBe(180);
  });

  test("pinching zooms the path, not the page", async ({ page }) => {
    const path = page.getByRole("slider", { name: "How far ahead" });
    const { x, y, width, height } = (await path.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const fingers = (apart: number) =>
      [-1, 1].map((side, id) => ({ x: x + width / 2 + side * apart, y: y + height * 0.7, id }));
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(30) });
    for (let apart = 40; apart <= 300; apart += 20)
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(apart) });
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);
    const span = await measureSpan(page);
    expect(span).toBeGreaterThan(12);
    expect(span).toBeLessThan(24);
  });

  test("a trackpad pinch zooms, and a sideways swipe moves on", async ({ page }) => {
    const path = page.getByRole("slider", { name: "How far ahead" });
    const { x, y, width, height } = (await path.boundingBox())!;
    await page.mouse.move(x + width / 2, y + height * 0.7);
    await page.keyboard.down("Control");
    for (let turn = 0; turn < 6; turn += 1) await page.mouse.wheel(0, -40);
    await page.keyboard.up("Control");
    const before = await measureSpan(page);
    expect(before).toBeLessThan(40);
    const month = Number(await path.getAttribute("aria-valuenow"));
    await page.mouse.wheel(width, 0);
    await expect.poll(async () => Number(await path.getAttribute("aria-valuenow"))).toBeGreaterThan(month);
    expect(Math.abs((await measureSpan(page)) - before)).toBeLessThanOrEqual(1);
  });

  test("holding a finger at the edge keeps time coming", async ({ page }) => {
    const path = page.getByRole("slider", { name: "How far ahead" });
    await page.getByRole("radio", { name: "1Y" }).click();
    const { x, y, width, height } = (await path.boundingBox())!;
    await page.mouse.move(x + width / 2, y + height * 0.7);
    await page.mouse.down();
    await page.mouse.move(x + width - 2, y + height * 0.7, { steps: 4 });
    await expect.poll(async () => Number(await path.getAttribute("aria-valuenow"))).toBeGreaterThan(15);
    await page.mouse.up();
  });
});
