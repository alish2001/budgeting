import { describe, expect, test } from "bun:test";
import { getPaths, getSpending, readQuestion, type Buy } from "@/lib/play/ask";
import { LEDGER, sum } from "@/lib/play/ledger";
import { arrange, groupOf, pile, setKnown, readSplit, split } from "@/lib/play/split";

const ask = (text: string) => readQuestion(text) as Buy;

describe("Ask reads a sentence", () => {
  test("keeps prices, terms, rates and down payments apart", () => {
    expect(ask("What if I finance a $35,000 car over 5 years at 6.5% with $5,000 down?")).toMatchObject({
      kind: "buy", label: "Car", price: 35_000, months: 60, annualRate: 6.5, downPayment: 5000, way: "finance",
    });
    expect(ask("can i afford a trip to Japan for 6k")).toMatchObject({ label: "Trip to Japan", price: 6000 });
  });

  test("a follow-up changes only what it mentions", () => {
    const first = ask("Can I buy a $4,500 Eight Sleep?");
    const longer = readQuestion("over 24 months at 0%", first);
    expect(longer).toEqual({ ...first, way: "finance", months: 24, annualRate: 0 });
    expect(readQuestion("make it $3,000", longer)).toMatchObject({ price: 3000, months: 24 });
    expect(readQuestion("what if I wait", first)).toEqual({ ...first, way: "save" });
  });

  test("says so when it can't", () => {
    expect(readQuestion("what's the weather")).toBeNull();
    expect(readQuestion("how much do I spend on helicopters")).toBeNull();
  });

  test("every way of paying ends with the same money, less any interest", () => {
    const [now, save, finance] = getPaths(ask("finance a $4,500 couch over 12 months at 10%"));
    expect(save.money.at(-1)).toBeCloseTo(now.money.at(-1)!);
    expect(now.money.at(-1)! - finance.money.at(-1)!).toBeCloseTo(247, 0);
  });

  test("parts add up to the average", () => {
    const { average, parts } = getSpending({ kind: "spend", word: "food" });
    expect(parts.reduce((total, { amount }) => total + amount, 0)).toBeCloseTo(average);
  });
});

describe("Sort", () => {
  setKnown(LEDGER);

  test("loses nothing, however it's split", () => {
    for (const by of ["kind", "part", "shop", "need", "who", "how", "when", "size", { word: "coffee" }] as const) {
      const groups = split(LEDGER, by);
      expect(sum(groups.flatMap(({ purchases }) => purchases))).toBeCloseTo(sum(LEDGER));
    }
  });

  test("reads a request, and one fix covers the whole shop", () => {
    expect(readSplit("who was it for?", "kind")).toBe("who");
    expect(readSplit("coffee and the rest", "kind")).toEqual({ word: "coffee" });
    expect(readSplit("break it down more", "kind")).toBe("part");
    const purchase = LEDGER.find(({ shop }) => shop.name === "Hop Rides")!;
    expect(groupOf(purchase, "need", { "Hop Rides": { need: "Needs" } })).toBe("Needs");
  });

  test("dots never overlap, and piles stay inside", () => {
    const { spots, radius } = pile([9, 4, 4, 2, 2, 2, 1, 1]);
    spots.forEach((a, i) => spots.slice(i + 1).forEach((b) => {
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r);
    }));
    for (const { x, y, r } of arrange([radius, 5, 3], 390, 430, 46).circles) {
      expect(x - r).toBeGreaterThanOrEqual(0);
      expect(x + r).toBeLessThanOrEqual(390);
      expect(y + r).toBeLessThanOrEqual(430.01);
    }
  });
});
