/** The check that real card numbers and Canadian social insurance numbers pass, and most other figures don't. */
function isGenuine(digits: string): boolean {
  const sum = [...digits].reverse().reduce((so, digit, index) => {
    const value = Number(digit) * (index % 2 === 1 ? 2 : 1);
    return so + (value > 9 ? value - 9 : value);
  }, 0);
  return sum % 10 === 0;
}

/** Only the end, which is how statements tell accounts apart. */
const hide = (found: string) => `…${found.replace(/\D/g, "").slice(-4)}`;

/**
 * Takes out numbers that identify someone before a pasted statement goes anywhere. Amounts,
 * dates and how many shares someone has stay as they are, so when in doubt it leaves them.
 * A comma may come right before or after, as in a CSV: amounts have at most three digits there.
 */
export function hideNumbers(text: string): string {
  return text
    // Cards, in the groups they're printed in. None begin like a year or a round amount
    .replace(/(?<![\d.$-])(?:(?:[3-6]\d{3}|2[2-7]\d\d)([ -])\d{4}\1\d{4}\1\d{4}|\d{4}([ -])\d{6}\2\d{5})(?![\d.-]*\d)/g, (found) => (isGenuine(found.replace(/\D/g, "")) ? hide(found) : found))
    // Canadian and American social insurance numbers. Nothing of these is worth keeping
    .replace(/(?<![\d.$-]|\d,)\d{3}([ -])\d{3}\1\d{3}(?![\d.-]*\d)/g, (found) => (isGenuine(found.replace(/\D/g, "")) ? "[hidden]" : found))
    .replace(/(?<![\d.$-]|\d,)\d{3}-\d{2}-\d{4}(?![\d.-]*\d)/g, "[hidden]")
    .replace(/(?<![\d.$-])\d{9}(?![\d.-]*\d)/g, (found) => (isGenuine(found) ? "[hidden]" : hide(found)))
    .replace(/(?<![\d.$-])\d{10,}(?![\d.-]*\d)/g, hide);
}
