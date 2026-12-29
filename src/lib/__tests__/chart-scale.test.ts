import { describe, expect, test } from "bun:test";
import { getMoneyScale, getMonthTicks } from "@/lib/chart-scale";

describe("getMoneyScale", () => {
  test("round steps that hold every value", () => {
    expect(getMoneyScale([0, 45_000, 132_495]).ticks).toEqual([0, 50_000, 100_000, 150_000]);
    expect(getMoneyScale([0, -3_818]).ticks).toEqual([-4_000, -3_000, -2_000, -1_000, 0]);
    expect(getMoneyScale([-547_808, 383_813])).toMatchObject({ high: 500_000, ticks: [-500_000, 0, 500_000] });
  });

  test("dipping just past a round amount doesn't add a whole step", () => {
    const { low, ticks } = getMoneyScale([-3_500, 0, 330_000]);
    expect(low).toBeCloseTo(-3_500);
    expect(ticks[0]).toBe(0);
  });

  test("a flat line still has room around it", () => {
    const { low, high } = getMoneyScale([0, 0]);
    expect(low).toBe(0);
    expect(high).toBeGreaterThan(0);
  });
});

test("months are marked evenly, from today to the end", () => {
  expect(getMonthTicks(12)).toEqual([0, 3, 6, 9, 12]);
  expect(getMonthTicks(36)).toEqual([0, 6, 12, 18, 24, 30, 36]);
  expect(getMonthTicks(120)).toEqual([0, 24, 48, 72, 96, 120]);
  for (const months of [60, 240, 360]) {
    const ticks = getMonthTicks(months);
    expect(ticks[ticks.length - 1]).toBe(months);
    expect(ticks.length).toBeLessThanOrEqual(7);
  }
});
