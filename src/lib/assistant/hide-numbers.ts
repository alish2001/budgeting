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

/** Most people's accounts have seven digits or so, which could be any figure. These words give them away. */
const ACCOUNT = String.raw`(?:accounts?|acct|a/c|compte)`;
const OWNER = String.raw`(?:${ACCOUNT}|loan|mortgage|member|client|customer|policy|transit|branch|succursale|institution)`;
/** "Account number", "Acct #", "Loan no." */
const MARKED = String.raw`(?:${OWNER}[ \t]*(?:number|num\b|no\b\.?|nr\b\.?|#|№)|num[ée]ro de compte)`;
/** Followed by cents, thousands or a "k", it's an amount after all. */
const WHOLE = String.raw`(?![\d.,-]*\d|[ \t]?[km%]\b|%)`;
const NUMBER = String.raw`\d(?:-?\d){4,}`;
/** Transit, institution and account, as on a cheque. */
const ON_A_CHEQUE = /(?<![\d.,$-])\d{5}([ -])\d{3}\1\d{5,12}(?![\d.,-]*\d)/g;
const AFTER_MARK = new RegExp(String.raw`\b(${MARKED}[ \t]*(?:is\b)?[:=|]?\s{0,3})(${NUMBER})${WHOLE}`, "gi");
/** Without "number" it could be what's in the account, so only what has the length of one. */
const AFTER_ACCOUNT = new RegExp(String.raw`\b(${ACCOUNT}[ \t]*[:=|]?[ \t]*)(0\d{4,7}|\d(?:-?\d){6,7})${WHOLE}`, "gi");
const AFTER_TRANSIT = new RegExp(String.raw`\b(transit[ \t]*[:=|]?[ \t]*)(\d{5}(?:[ -]\d{3})?)${WHOLE}`, "gi");
const AFTER_INSTITUTION = new RegExp(String.raw`\b(institution(?:[ \t]*(?:number|no\b\.?|#))?[ \t]*[:=|]?[ \t]*)(\d{3})${WHOLE}`, "gi");

const isDate = (found: string) => /^(?:19|20)\d\d(-?)(?:0[1-9]|1[0-2])\1(?:[0-2]\d|3[01])$/.test(found);
/** Two accounts can still be told apart, without giving most of a short number away. */
const hideShort = (found: string) => `…${found.replace(/\D/g, "").slice(-3)}`;

const COLUMN = new RegExp(String.raw`^"?(?:${MARKED}|${ACCOUNT}|transit|institution)"?$`, "i");
const CELLS: Record<string, RegExp> = { "|": /\|/, "\t": /\t/, ",": /,(?=(?:[^"]*"[^"]*")*[^"]*$)/, ";": /;(?=(?:[^"]*"[^"]*")*[^"]*$)/ };

/** In a table the word is only at the top: "Account Number, Date, Amount". */
function hideColumns(text: string): string {
  let split: RegExp | null = null;
  let separator = "";
  let columns: number[] = [];
  return text.split("\n").map((line) => {
    // Nothing in a table is this long, and it would take a while
    if (line.length > 2_000) return line;
    for (const [sign, pattern] of Object.entries(CELLS)) {
      if (!line.includes(sign)) continue;
      const found = line.split(pattern).flatMap((cell, index) => (COLUMN.test(cell.trim()) ? [index] : []));
      if (found.length === 0) continue;
      [split, separator, columns] = [pattern, sign, found];
      return line;
    }
    if (!split || !line.includes(separator)) {
      split = null;
      return line;
    }
    return line.split(split)
      .map((cell, index) => (columns.includes(index) && /^\s*"?[\d -]{3,}"?\s*$/.test(cell) ? cell.replace(/\d[\d -]*\d/, hideShort) : cell))
      .join(separator);
  }).join("\n");
}

/**
 * Takes out numbers that identify someone before a pasted statement goes anywhere. Amounts,
 * dates and how many shares someone has stay as they are, so when in doubt it leaves them.
 * A comma may come right before or after, as in a CSV: amounts have at most three digits there.
 */
export function hideNumbers(text: string): string {
  return hideColumns(text)
    .replace(ON_A_CHEQUE, hideShort)
    // Cards, in the groups they're printed in. None begin like a year or a round amount
    .replace(/(?<![\d.$-])(?:(?:[3-6]\d{3}|2[2-7]\d\d)([ -])\d{4}\1\d{4}\1\d{4}|\d{4}([ -])\d{6}\2\d{5})(?![\d.-]*\d)/g, (found) => (isGenuine(found.replace(/\D/g, "")) ? hide(found) : found))
    // Canadian and American social insurance numbers. Nothing of these is worth keeping
    .replace(/(?<![\d.$-]|\d,)\d{3}([ -])\d{3}\1\d{3}(?![\d.-]*\d)/g, (found) => (isGenuine(found.replace(/\D/g, "")) ? "[hidden]" : found))
    .replace(/(?<![\d.$-]|\d,)\d{3}-\d{2}-\d{4}(?![\d.-]*\d)/g, "[hidden]")
    .replace(/(?<![\d.$-])\d{9}(?![\d.-]*\d)/g, (found) => (isGenuine(found) ? "[hidden]" : hide(found)))
    .replace(/(?<![\d.$-])\d{10,}(?![\d.-]*\d)/g, hide)
    .replace(AFTER_MARK, (found, words: string, number: string) => (isDate(number) ? found : words + hideShort(number)))
    .replace(AFTER_ACCOUNT, (found, words: string, number: string) => (isDate(number) ? found : words + hideShort(number)))
    .replace(AFTER_TRANSIT, "$1[hidden]")
    .replace(AFTER_INSTITUTION, "$1[hidden]");
}
