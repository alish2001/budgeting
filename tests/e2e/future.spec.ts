import { expect, test } from "@playwright/test";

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
