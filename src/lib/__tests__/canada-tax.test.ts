import { describe, expect, test } from "bun:test";
import { calculateSalary, REGIONS, type RegionCode } from "@/lib/canada-tax";

describe("Canadian salaries, 2027", () => {
  // Published by independent 2027 calculators.
  test.each([
    ["ON", 80_000, 60_575],
    ["ON", 100_000, 74_437],
    ["ON", 150_000, 104_882],
    ["ON", 200_000, 131_997],
    ["BC", 100_000, 75_518],
    ["AB", 100_000, 74_664],
    ["SK", 100_000, 72_570],
    ["MB", 100_000, 71_591],
    ["NB", 100_000, 71_457],
    ["NL", 100_000, 71_083],
    ["NS", 100_000, 69_167],
  ] as [RegionCode, number, number][])("%s: %d leaves %d", (region, gross, takeHome) => {
    expect(Math.abs(calculateSalary({ gross, region }).takeHome - takeHome)).toBeLessThanOrEqual(2);
  });

  test("Ontario at $80,000 matches line by line", () => {
    const pay = calculateSalary({ gross: 80_000, region: "ON" });
    expect(Math.round(pay.federalTax)).toBe(9_092);
    expect(Math.round(pay.regionalTax)).toBe(4_831);
    expect(pay.pension).toBeCloseTo(4_341, 2);
    expect(pay.insurance).toBeCloseTo(1_161.12, 2);
  });

  // The CRA publishes, per bracket, how much less it costs than its rate implies.
  // Matching the top one checks every threshold and rate below it.
  test.each([
    ["AB", 12_577], ["BC", 23_156], ["MB", 5_567], ["NB", 11_579], ["NL", 23_576], ["NS", 9_608],
    ["NT", 8_655], ["NU", 8_662], ["ON", 8_168], ["PE", 8_464], ["SK", 4_316], ["YT", 18_380],
  ] as [RegionCode, number][])("%s brackets add up to the CRA constant", (region, constant) => {
    const { brackets } = REGIONS[region];
    const total = brackets.reduce(
      (sum, [from, rate], index) => sum + from * (rate - (brackets[index - 1]?.[1] ?? 0)),
      0,
    );
    expect(Math.abs(total - constant)).toBeLessThanOrEqual(1);
  });

  test("Quebec uses its own pension, parental insurance and federal reduction", () => {
    const pay = calculateSalary({ gross: 100_000, region: "QC" });
    expect(pay.pension).toBeCloseTo(4_611.6 + 428, 2);
    expect(pay.insurance).toBeCloseTo(913.32 + 430, 2);
    // Worked by hand from Revenu Québec's thresholds: 97,345 taxable.
    expect(pay.regionalTax).toBeCloseTo(56_055 * 0.14 + 41_290 * 0.19 - 19_549 * 0.14, 2);
  });

  test("RRSP money comes out before tax, so it costs less than it adds", () => {
    const without = calculateSalary({ gross: 180_000, region: "ON" });
    const own = calculateSalary({ gross: 180_000, region: "ON", ownRrsp: 7_200 });
    const matched = calculateSalary({
      gross: 180_000, region: "ON", ownRrsp: 7_200, employerRrsp: 7_200,
    });
    const cost = without.takeHome - own.takeHome;
    expect(cost).toBeGreaterThan(3_900);
    expect(cost).toBeLessThan(4_100);
    // Above every contribution ceiling, a match is free.
    expect(matched.takeHome).toBeCloseTo(own.takeHome, 6);
  });

  test("never charges below zero, and more pay always means more take-home", () => {
    for (const region of Object.keys(REGIONS) as RegionCode[]) {
      let last = -1;
      for (let gross = 0; gross <= 600_000; gross += 2_500) {
        const pay = calculateSalary({ gross, region });
        expect(Math.min(pay.federalTax, pay.regionalTax)).toBeGreaterThanOrEqual(0);
        expect(pay.takeHome).toBeGreaterThan(last);
        last = pay.takeHome;
      }
    }
  });
});
