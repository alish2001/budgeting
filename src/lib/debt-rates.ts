import type { ImportedAccount } from "@/lib/account-import";

/**
 * What debts usually cost a year in Canada, for when a source doesn't say. Checked December
 * 2026: averages banks reported to the Bank of Canada in September, and prime at 4.95%.
 */
const TYPICAL: [debt: RegExp, rate: number, what: string][] = [
  // Federal ones charge nothing and the provinces differ, so there is no usual rate.
  [/student|osap|nslsc/i, 0, "student loan"],
  // Prime plus a half.
  [/heloc|home equity/i, 5.45, "home equity line"],
  [/mortgage/i, 4.7, "mortgage"],
  [/line of credit|\bs?loc\b/i, 8.4, "line of credit"],
  [/\bcar\b|\bauto\b|vehicle|truck/i, 6.5, "car loan"],
  [/^loan\b|\bloan\b/i, 7.5, "loan"],
];
/** The usual one on purchases. */
export const CARD_RATE = 20.99;

/** A rate to start from, and what it's usual for. Null when any guess would be made up. */
export function guessRate(
  { label, owedAs, isCard }: Pick<ImportedAccount, "label" | "owedAs" | "isCard">,
  currency: string,
): { rate: number; what: string } | null {
  if (currency !== "CAD") return null;
  if (isCard) return { rate: CARD_RATE, what: "credit card" };
  if (!owedAs || owedAs === "other liability") return null;
  // Its name says more than its type.
  const found = TYPICAL.find(([debt]) => debt.test(label)) ?? TYPICAL.find(([debt]) => debt.test(owedAs));
  return found && found[1] > 0 ? { rate: found[1], what: found[2] } : null;
}
