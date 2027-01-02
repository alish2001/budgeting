import { describe, expect, test } from "bun:test";
import type { HoldingSeries } from "@/backend/queries";
import { stepOf } from "@/components/rewind/series";
import { describeDay } from "@/lib/assistant/rewound";
import type { RewoundPast } from "@/lib/assistant/stage";

const days = ["2023-01-01", "2023-07-01", "2024-01-01", "2024-07-01", "2025-01-01"];
const holding = (name: string, group: HoldingSeries["group"], from: number, values: (number | null)[], isEstimate: 0 | 1 = 0): HoldingSeries => ({
  accountId: name, account: name, institution: null, accountKind: "", assetId: "cad", symbol: "CAD", asset: "Canadian dollar", assetKind: "currency",
  group, quote: "CAD", market: null, from, values, units: [], prices: [], estimates: [[from, isEstimate]],
});
const past = {
  days, gaps: [], facts: [],
  moments: [{ on: "2024-02-01", label: "Van" }, { on: "2024-12-01", label: "Van loan paid off" }],
  holdings: [
    holding("Chequing", "cash", 0, [1_000, 2_000, 3_000, 4_000, 5_000]),
    holding("Van", "vehicles", 3, [30_000, 27_000], 1),
    holding("Van loan", "debts", 3, [-20_000, null]),
  ],
} satisfies RewoundPast;

describe("a day in Rewind, for the assistant", () => {
  test("says what there was, and what made the difference in the year before", () => {
    expect(describeDay(past, 3, { asked: "2024-06-20" })).toMatchObject({
      day: "2024-07-01", netWorth: 14_000, netWorthToday: 32_000, firstDay: "2023-01-01",
      held: ["Van | 30000 | worked out", "Van loan | -20000", "Chequing | 4000"],
      moments: ["2024-02-01 Van"], workedOutPercent: 56,
      compared: { since: "2023-07-01", change: 12_000, mostBecauseOf: ["Van +30000 (wasn’t there)", "Van loan -20000 (wasn’t there)", "Chequing +2000 (was 2000)"] },
    });
  });

  test("compares with the day that was asked for, and sees what’s gone", () => {
    expect(describeDay(past, 4, { since: "2024-07-01" }).compared).toEqual({
      since: "2024-07-01", netWorthThen: 14_000, change: 18_000,
      mostBecauseOf: ["Van loan +20000 (gone since)", "Van -3000 (was 30000)", "Chequing +1000 (was 4000)"],
    });
  });

  test("a day between steps goes to the next, but never into another month", () => {
    const steps = ["2024-06-20", "2024-06-27", "2024-07-04"];
    expect(["2019-01-01", "2024-06-21", "2024-06-30", "2024-07-01", "2024-08-01"].map((day) => stepOf(steps, day))).toEqual([0, 1, 1, 2, 2]);
  });

  test("says so when a day is from before anything is known", () => {
    const first = describeDay(past, 0, { asked: "2019-01-01" });
    expect(first.note).toContain("2023-01-01");
    expect(first).not.toHaveProperty("compared");
  });
});
