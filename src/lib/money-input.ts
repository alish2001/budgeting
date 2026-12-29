/**
 * Parsing for "calculator style" money input.
 *
 * Everything in a plan is monthly, so a period suffix converts as you type:
 * "1200/yr" is 100, "250 biweekly" is 541.67. Plain arithmetic works too.
 */

const PERIODS: { pattern: RegExp; perMonth: number }[] = [
  { pattern: /(?:\/|per |every )?\s*(?:2 ?wks?|2 ?weeks|bi-?weekly|fortnight(?:ly)?)$/i, perMonth: 26 / 12 },
  { pattern: /(?:(?:\/|per |a )\s*(?:yr|year|y|annum)|yearly|annually|annual)$/i, perMonth: 1 / 12 },
  { pattern: /(?:(?:\/|per |a )\s*(?:qtr|quarter|q)|quarterly)$/i, perMonth: 1 / 3 },
  { pattern: /(?:(?:\/|per |a )\s*(?:wk|week|w)|weekly)$/i, perMonth: 52 / 12 },
  { pattern: /(?:(?:\/|per |a )\s*(?:day|d)|daily)$/i, perMonth: 365 / 12 },
  { pattern: /(?:(?:\/|per |a )\s*(?:mo|month|m)|monthly)$/i, perMonth: 1 },
];

/** Recursive-descent evaluator for + - * / and parentheses. */
function evaluate(source: string): number | null {
  const tokens = source.match(/\d+(?:\.\d*)?|\.\d+|[-+*/()]/g);
  if (!tokens || tokens.join("") !== source.replace(/\s+/g, "")) return null;
  // "12 34" is two numbers, not 1234.
  if (/[\d.)]\s+[\d.(]/.test(source)) return null;

  let index = 0;

  const factor = (): number => {
    const token = tokens[index++];
    if (token === "-") return -factor();
    if (token === "+") return factor();
    if (token === "(") {
      const value = expression();
      if (tokens[index++] !== ")") return NaN;
      return value;
    }
    return token === undefined ? NaN : Number(token);
  };

  const term = (): number => {
    let value = factor();
    while (tokens[index] === "*" || tokens[index] === "/") {
      const operator = tokens[index++];
      const right = factor();
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  };

  function expression(): number {
    let value = term();
    while (tokens![index] === "+" || tokens![index] === "-") {
      const operator = tokens![index++];
      const right = term();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  }

  const result = expression();
  return index === tokens.length && Number.isFinite(result) ? result : null;
}

/** Monthly amount in dollars (rounded to cents), or null if unreadable. */
export function parseAmount(input: string): number | null {
  let text = input.trim().replace(/^=/, "").replace(/\$/g, "");
  if (!text) return null;

  let perMonth = 1;
  for (const period of PERIODS) {
    const match = text.match(period.pattern);
    if (match && match.index !== undefined && match.index > 0) {
      perMonth = period.perMonth;
      text = text.slice(0, match.index);
      break;
    }
  }

  text = text
    .replace(/\d{1,3}(?:,\d{3})+(?!\d)/g, (value) => value.replace(/,/g, ""))
    .replace(/(\d+(?:\.\d+)?)\s*k\b/gi, (_, value: string) => String(Number(value) * 1000))
    .replace(/(\d+(?:\.\d+)?)\s*%/g, "($1/100)")
    .replace(/[×x]/gi, "*")
    .replace(/÷/g, "/")
    .trim();

  const value = evaluate(text);
  if (value === null || value < 0) return null;
  return Math.round(value * perMonth * 100) / 100;
}

/** Like parseAmount, but a number without a period is already yearly. */
export function parseYearlyAmount(input: string): number | null {
  const amount = parseAmount(input);
  if (amount === null) return null;
  const text = input.trim();
  const hasPeriod = PERIODS.some(({ pattern }) => (text.match(pattern)?.index ?? 0) > 0);
  return hasPeriod ? Math.round(amount * 12) : amount;
}

/** Whether the text is a sum or conversion rather than a plain number. */
export function isCalculation(input: string): boolean {
  return parseAmount(input) !== null && !/^\s*\$?[\d,]*\.?\d*\s*$/.test(input);
}

export interface QuickEntry {
  label: string;
  amount: number | null;
}

/**
 * Split "Groceries 550" into a label and an amount. The label is the shortest
 * leading run of words that leaves a readable amount, so "401k 620" and
 * "Route 66 gas 40" both work. "420 dining" is accepted as well.
 */
export function parseQuickEntry(input: string): QuickEntry {
  const words = input.trim().split(/\s+/).filter(Boolean);

  for (let split = 1; split < words.length; split += 1) {
    const amount = parseAmount(words.slice(split).join(" "));
    if (amount !== null) {
      const label = words.slice(0, split).join(" ").replace(/[:=]$/, "");
      if (label && /[a-z]/i.test(label)) return { label, amount };
    }
  }

  if (words.length > 1 && /^\$?[\d.,]+$/.test(words[0])) {
    const amount = parseAmount(words[0]);
    if (amount !== null) return { label: words.slice(1).join(" "), amount };
  }

  return { label: words.join(" "), amount: null };
}
