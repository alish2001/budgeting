import { describe, expect, test } from "bun:test";
import type { Lens } from "@/lib/lens";
import { createSampleYear } from "@/lib/wrapped/sample";
import { getCash, getWrapped } from "@/lib/wrapped/story";

function createLens(rows: [date: string, merchant: string, amount: number][]): Lens {
  const names = [...new Set(rows.map(([, name]) => name))];
  return {
    angles: [],
    merchants: names.map((name) => ({ name, path: [name === "Rent" ? "Home" : "Food"], tags: {}, unsure: false })),
    purchases: rows.map(([date, merchant, amount]) => ({ date, merchant, label: merchant, amount })),
  };
}
const daily = (month: string, name: string, count: number, amount = 5, from = 1) =>
  Array.from({ length: count }, (_, index): [string, string, number] => [
    `${month}-${String(from + index).padStart(2, "0")}`, name, amount,
  ]);

describe("the sample year", () => {
  const story = getWrapped(createSampleYear())!;

  test("adds up the same way from every side", () => {
    const cents = (amounts: number[]) => Math.round(amounts.reduce((sum, amount) => sum + amount * 100, 0));
    expect(cents(story.purchases.map(({ amount }) => amount))).toBe(Math.round(story.total * 100));
    expect(cents(story.kinds.map(({ total }) => total))).toBe(Math.round(story.total * 100));
    expect(cents(story.months.map(({ total }) => total))).toBe(Math.round(story.total * 100));
    expect(story.places.reduce((sum, { visits }) => sum + visits, 0)).toBe(story.purchases.length);
  });

  test("tells the story it was written for", () => {
    expect(story.title).toBe("2026");
    expect(story.months).toHaveLength(12);
    expect(story.places[story.favourite!.place].name).toBe("Bluebird Coffee");
    expect(story.guesses).toHaveLength(3);
    expect(story.places[story.purchases[story.big!].place].name).toBe("Skyline Air");
  });
});

describe("getWrapped", () => {
  test("needs enough to tell", () => {
    expect(getWrapped(createLens(daily("2026-03", "Cafe", 6)))).toBeNull();
    expect(getWrapped(createLens([]))).toBeNull();
  });

  test("takes refunds off what was bought", () => {
    const story = getWrapped(
      createLens([...daily("2026-03", "Cafe", 20), ["2026-03-04", "Coat", 90], ["2026-03-09", "Coat", -90], ["2026-03-10", "Hat", 30], ["2026-03-12", "Hat", -10]]),
    )!;
    expect(story.places.map(({ name }) => name)).toEqual(["Cafe", "Hat"]);
    expect(story.total).toBe(120);
  });

  test("leaves the edge of another year out of a calendar year", () => {
    const rows = ["01", "03", "06", "09", "11", "12"].flatMap((month) => daily(`2026-${month}`, "Cafe", 10));
    const story = getWrapped(createLens([["2025-12-30", "Cafe", 5], ...rows]))!;
    expect(story.title).toBe("2026");
    expect(story.purchases).toHaveLength(60);
    expect(story.purchases[0].day).toBe(0);
  });

  test("tells this year when there are years of purchases", () => {
    const rows = ["2024", "2025", "2026"].flatMap((year) =>
      ["01", "03", "06", "09", "11", "12"].flatMap((month) => daily(`${year}-${month}`, "Cafe", 28)));
    const story = getWrapped(createLens(rows))!;
    expect(story.title).toBe("2026");
    expect(story.purchases).toHaveLength(168);
  });

  test("keeps to twelve months across two calendar years", () => {
    const rows = ["2025-01", "2025-08", "2025-11", "2026-02", "2026-06"].flatMap((month) => daily(month, "Cafe", 12));
    const story = getWrapped(createLens(rows))!;
    expect(story.title).toBe("last 10 months");
    expect(story.from).toBe("2025-08-01");
    expect(story.isCalendarYear).toBe(false);
  });

  test("never calls rent the big moment", () => {
    const rent = ["01", "02", "03", "04", "05"].map((month): [string, string, number] => [`2026-${month}-01`, "Rent", 1500]);
    const story = getWrapped(createLens([...rent, ...daily("2026-02", "Cafe", 20), ["2026-03-08", "Bike", 400]]))!;
    expect(story.places[story.purchases[story.big!].place].name).toBe("Bike");
  });

  test("bank fees and transfers count as money, not as places", () => {
    const story = getWrapped(createLens([...daily("2026-02", "Cafe", 12), ...daily("2026-03", "Bank fees", 14), ["2026-03-20", "E-transfer", 900]]))!;
    expect(story.places[story.favourite!.place].name).toBe("Cafe");
    expect(story.placeCount).toBe(1);
    expect(story.places[story.purchases[story.big!].place].name).toBe("Cafe");
    expect(story.total).toBe(1030);
  });

  test("a tie for first place is nobody's favourite", () => {
    const story = getWrapped(createLens([...daily("2026-02", "Cafe", 12), ...daily("2026-03", "Diner", 12)]))!;
    expect(story.favourite).toBeNull();
    expect(story.guesses).toEqual([]);
  });

  test("counts days in a row once each", () => {
    const story = getWrapped(createLens([...daily("2026-02", "Cafe", 4), ...daily("2026-02", "Cafe", 2), ...daily("2026-03", "Cafe", 3), ...daily("2026-04", "Diner", 12)].sort((a, b) => a[0].localeCompare(b[0])) as [string, string, number][]));
    // 9 at the cafe, 12 at the diner, all twelve in a row
    expect(story!.favourite!.daysInARow).toBe(12);
  });
});

test("cash picks a note that keeps the pile readable", () => {
  expect(getCash(40_000)).toEqual({ name: "twenties", count: 2000, metres: 305, bundles: 20 });
  expect(getCash(4_000).name).toBe("fives");
  expect(getCash(200_000).name).toBe("hundreds");
});
