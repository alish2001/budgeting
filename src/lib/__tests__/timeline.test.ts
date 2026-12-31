import { describe, expect, test } from "bun:test";
import { fitWindow, getTickStep, getValueRange, nearestShown, reveal, zoomAround } from "@/lib/timeline";

describe("timeline", () => {
  test("the month under the fingers stays put while zooming", () => {
    const window = zoomAround(120, 0.25, 40, 360);
    expect(window).toEqual({ from: 110, span: 40 });
    expect(window.from + 0.25 * window.span).toBe(120);
  });

  test("never shows the past, more than there is, or less than a season", () => {
    expect(zoomAround(2, 0.5, 60, 360)).toEqual({ from: 0, span: 60 });
    expect(zoomAround(355, 0.5, 60, 360)).toEqual({ from: 300, span: 60 });
    expect(fitWindow({ from: 50, span: 900 }, 360)).toEqual({ from: 0, span: 360 });
    expect(zoomAround(100, 0.5, 0.1, 360).span).toBe(3);
  });

  test("slides only as far as it must", () => {
    const window = { from: 10, span: 12 };
    expect(reveal(window, 15)).toEqual(window);
    expect(reveal(window, 30).from).toBe(18);
    expect(reveal(window, 4).from).toBe(4);
  });

  test("looks at a whole month that's on screen", () => {
    expect(nearestShown({ from: 10.4, span: 6 }, 2)).toBe(11);
    expect(nearestShown({ from: 10.4, span: 6 }, 90)).toBe(16);
    expect(nearestShown({ from: 0, span: 360 }, 120)).toBe(120);
  });

  test("marks fit the width", () => {
    expect(getTickStep(360, 4)).toBe(120);
    expect(getTickStep(360, 7)).toBe(60);
    expect(getTickStep(12, 4)).toBe(3);
    expect(getTickStep(3, 4)).toBe(1);
  });

  test("decades start from zero, months close in on the amounts", () => {
    expect(getValueRange(20_000, 900_000, 360)).toEqual({ closeness: 0, low: 0, high: 900_000 });
    const close = getValueRange(20_000, 21_000, 6);
    expect(close.low).toBeGreaterThan(19_000);
    expect(close.high).toBe(21_000);
  });

  test("a line that doesn't move still has room around it", () => {
    const { low, high } = getValueRange(0, 0, 6);
    expect(high).toBeGreaterThan(low);
    const debt = getValueRange(-5000, -5000, 6);
    expect(debt.low).toBeLessThan(-5000);
    expect(debt.high).toBeGreaterThan(-5000);
  });
});
