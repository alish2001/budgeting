import type { SpendingLog, Transaction } from "@/lib/spending";

export interface SpendingDelta {
  upserts: Transaction[];
  deletes: string[];
}

export function transactionDelta(before: Transaction[], after: Transaction[]): SpendingDelta {
  const previous = new Map(before.map(row => [row.id, row]));
  const upserts: Transaction[] = [];
  for (const row of after) {
    const old = previous.get(row.id);
    if (old !== row && (!old || JSON.stringify(old) !== JSON.stringify(row))) upserts.push(row);
    previous.delete(row.id);
  }
  return { upserts, deletes: [...previous.keys()] };
}

export function spendingPatch(before: SpendingLog, after: SpendingLog) {
  const delta = transactionDelta(before.transactions, after.transactions);
  const changed = (key: keyof Omit<SpendingLog, "transactions">) =>
    before[key] !== after[key] && JSON.stringify(before[key]) !== JSON.stringify(after[key]);
  return {
    ...delta,
    ...(changed("rules") && { rules: after.rules }),
    ...(changed("names") && { names: after.names }),
    ...(changed("tags") && { tags: after.tags }),
  };
}

export type SpendingPatch = ReturnType<typeof spendingPatch>;

/** Split transaction changes by UTF-8 size and row count. Only send metadata once. */
export function* batches({ upserts, deletes, tags, ...metadata }: SpendingPatch): Generator<SpendingPatch> {
  const encoder = new TextEncoder();
  let batch: SpendingPatch = { upserts: [], deletes: [], ...metadata };
  let bytes = 0;
  for (const row of [...deletes, ...upserts]) {
    const size = encoder.encode(JSON.stringify(row)).length + 1;
    if (bytes && (bytes + size > 512000 || batch.upserts.length + batch.deletes.length >= 1000)) {
      yield batch;
      batch = { upserts: [], deletes: [] };
      bytes = 0;
    }
    if (typeof row === "string") batch.deletes.push(row);
    else batch.upserts.push(row);
    bytes += size;
  }
  // Tag links require their purchases to exist, including rows from the last batch.
  if (tags) batch.tags = tags;
  yield batch;
}
