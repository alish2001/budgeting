import { describe, expect, test } from "bun:test";
import { createDefaultPlan } from "@/lib/budget-plan";
import { parseLens, type Lens } from "@/lib/lens";
import { EMPTY_SPENDING, mergeSpending, normalizeSpending, syncTransactions, type SpendingLog } from "@/lib/spending";
import { describeWithFile } from "@/lib/tagged-file";

const file = (purchases: object[], merchants: object[]): Lens => {
  const result = parseLens({
    format: "oversight-spending", version: 1, angles: [{ id: "need", label: "Need or want" }, { id: "what", label: "What" }], merchants, purchases,
  });
  if ("error" in result) throw new Error(result.error);
  return result.lens;
};
const SHOPS = [
  { name: "Slice Theory", path: ["Food", "Pizza"], tags: { need: "Want", what: "Dinner" } },
  { name: "Green Basket", path: ["Food", "Groceries"], tags: { need: "Need" } },
];
const plan = createDefaultPlan();
const synced: SpendingLog = {
  ...EMPTY_SPENDING,
  transactions: [
    { id: "lunchmoney:1", date: "2026-01-03", label: "Slice Theory", amount: 20 },
    { id: "lunchmoney:2", date: "2026-01-20", label: "Slice Theory", amount: 12 },
  ],
};

describe("a tagged file", () => {
  test("describes the purchases that are here and adds none to a month that has some", () => {
    const { log, added, leftOut } = describeWithFile(plan, synced, file([
      { date: "2026-01-02", amount: 20, merchant: "Slice Theory", label: "SLICE THEORY #12", note: "Birthday", tags: { need: "Need" } },
      { date: "2026-01-04", amount: 99, merchant: "Green Basket" },
      { date: "2025-12-04", amount: 50, merchant: "Green Basket" },
    ], SHOPS));
    expect({ added, leftOut }).toEqual({ added: 1, leftOut: 1 });
    expect(log.transactions).toHaveLength(3);
    expect(log.transactions[0].note).toBe("Birthday");
    expect(log.tags!.shops["slice theory"]).toEqual({ name: "Slice Theory", path: ["Food", "Pizza"], tags: { need: "Want", "what-tag": "Dinner" }, unsure: false });
    expect(log.tags!.own).toEqual({ "lunchmoney:1": { tags: { need: "Need" } } });
    // The same file again changes nothing.
    expect(describeWithFile(plan, log, file([{ date: "2025-12-04", amount: 50, merchant: "Green Basket" }], SHOPS)).added).toBe(0);
  });

  test("never replaces what a person chose", () => {
    const chosen = { name: "Slice", path: ["Fun"], tags: {}, unsure: false, by: "person" as const };
    const mine = { path: ["Work"], unsure: false, by: "person" as const };
    const log = { ...synced, tags: { angles: [], shops: { "slice theory": chosen }, own: { "lunchmoney:1": mine } } };
    const { tags } = describeWithFile(plan, log, file([{ date: "2026-01-03", amount: 20, merchant: "Slice Theory" }], SHOPS)).log;
    expect(tags!.shops["slice theory"]).toEqual(chosen);
    expect(tags!.own["lunchmoney:1"]).toEqual(mine);
    expect(tags!.shops["green basket"].path).toEqual(["Food", "Groceries"]);
  });

  test("tells apart two shops with the same key", () => {
    const { log } = describeWithFile(plan, EMPTY_SPENDING, file([
      { date: "2026-01-02", amount: 1, merchant: "City Pool", label: "CITY OF SPRINGFIELD POOL" },
      { date: "2026-01-03", amount: 2, merchant: "City Pool", label: "CITY OF SPRINGFIELD POOL" },
      { date: "2026-01-04", amount: 3, merchant: "City Parking", label: "CITY OF SPRINGFIELD PARKING" },
    ], [{ name: "City Pool", path: ["Fun"] }, { name: "City Parking", path: ["Car"] }]));
    expect(log.tags!.shops["city of"].name).toBe("City Pool");
    expect(log.tags!.own[log.transactions[2].id]).toEqual({ shop: "City Parking", path: ["Car"], unsure: false });
  });

  test("what it said stays when a sync, a backup or storage brings the purchases back", () => {
    const { log } = describeWithFile(plan, EMPTY_SPENDING, file([
      { date: "2026-01-03", amount: 20, merchant: "Slice Theory", note: "Late", path: ["Food", "Work lunch"] },
    ], SHOPS));
    const after = syncTransactions(log, plan, {
      transactions: [{ id: "lunchmoney:1", date: "2026-01-03", label: "Slice Theory", amount: 20, kind: "spending" }],
      transactionPrefix: "lunchmoney:", since: "2026-01-01", until: "2026-01-31",
    });
    expect(after.transactions).toHaveLength(1);
    expect(after.transactions[0].note).toBe("Late");
    expect(after.tags!.own).toEqual({ "lunchmoney:1": { path: ["Food", "Work lunch"], unsure: false } });
    expect(normalizeSpending(JSON.parse(JSON.stringify(after)))).toEqual(after);
    expect(mergeSpending(EMPTY_SPENDING, after).tags).toEqual(after.tags);
  });
});
