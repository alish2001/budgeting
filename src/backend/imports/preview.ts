import type { ImportedData, ImportedTransaction } from "@/lib/account-import";
import { isCardPayment } from "@/lib/spending";

/** Review needs monthly category totals, never payees or transaction history.
 * Preserve the first date for the averaging window even if it was a transfer. */
export function reviewSummary(data: ImportedData): ImportedData {
  const totals = new Map<string, ImportedTransaction>();
  let latest = "";
  let oldest = data.until;
  for (const { date, amount, category, kind, label } of data.transactions) {
    if (date > latest) latest = date;
    if (date < oldest) oldest = date;
    if (kind === "excluded" || (!category && isCardPayment(label))) continue;
    const key = JSON.stringify([date.slice(0, 7), category, kind]);
    const row = totals.get(key) ?? { id: "", label: "", date, category, kind, amount: 0 };
    row.amount += Math.round((category ? amount : Math.max(0, amount)) * 100);
    totals.set(key, row);
  }
  const transactions = Array.from(totals.values(), row => ({ ...row, amount: row.amount / 100 }));
  transactions.push({ id: "", label: "", amount: 0, kind: "excluded", date: oldest });
  return { ...data, transactions, preview: { count: data.transactions.length, latest } };
}
