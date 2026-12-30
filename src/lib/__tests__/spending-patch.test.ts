import { expect, test } from "bun:test";
import { EMPTY_SPENDING } from "@/lib/spending";
import { batches, spendingPatch } from "@/lib/spending-patch";

test("50,000 purchases are bounded and editing one only sends one", () => {
  const transactions = Array.from({length: 50000}, (_, i) => ({
    id: String(i), amount: 3, date: "2026-01-01", label: "Example merchant", note: "🍎".repeat(i % 250),
  }));
  const before = { ...EMPTY_SPENDING, transactions };
  const chunks = [...batches(spendingPatch(EMPTY_SPENDING, before))];
  expect(chunks.flatMap(batch => batch.upserts)).toHaveLength(50000);
  for (const batch of chunks) {
    expect(batch.upserts.length).toBeLessThanOrEqual(1000);
    expect(Buffer.byteLength(JSON.stringify(batch))).toBeLessThan(513000);
  }
  const after = { ...before, transactions: transactions.slice() };
  after.transactions[0] = { ...transactions[0], amount: 7 };
  const patch = spendingPatch(before, after);
  expect(patch).toEqual({ upserts: [after.transactions[0]], deletes: [] });
  expect(Buffer.byteLength(JSON.stringify(patch))).toBeLessThan(200);
});

test("send tags only once all purchases exist", () => {
  const upserts = Array.from({ length: 1001 }, (_, i) => ({ id: String(i), amount: 1, date: "2026-01-01", label: "Tea" }));
  const tags = { angles: [], shops: {}, own: { "1000": { shop: "Tea" } } };
  const chunks = [...batches({ upserts, deletes: [], tags })];
  expect(chunks.map(batch => batch.tags)).toEqual([undefined, tags]);
});
