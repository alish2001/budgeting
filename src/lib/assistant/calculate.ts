/** Sums for the assistant. A small parser of its own, so nothing a model writes ever runs as code. */

const FUNCTIONS: Record<string, { counts: [number, number]; run: (...values: number[]) => number }> = {
  min: { counts: [1, 500], run: Math.min },
  max: { counts: [1, 500], run: Math.max },
  sum: { counts: [1, 500], run: (...values) => values.reduce((total, value) => total + value, 0) },
  avg: { counts: [1, 500], run: (...values) => values.reduce((total, value) => total + value, 0) / values.length },
  abs: { counts: [1, 1], run: Math.abs },
  round: { counts: [1, 2], run: (value, decimals = 0) => Math.round(value * 10 ** decimals) / 10 ** decimals },
  payment: {
    counts: [3, 3],
    run: (owed, percent, months) => {
      const monthly = percent / 1200;
      return monthly === 0 ? owed / months : (owed * monthly) / (1 - (1 + monthly) ** -months);
    },
  },
  grow: { counts: [3, 3], run: (amount, percent, years) => amount * (1 + percent / 100) ** years },
};

const DEEPEST = 60;

export function calculate(formula: string, known: ReadonlyMap<string, number> = new Map()): number {
  const tokens = formula.match(/\d[\d_]*(?:\.\d+)?|\.\d+|[a-z]\w*|\*\*|[-+*/^(),%]|\S/gi) ?? [];
  let at = 0;
  let depth = 0;
  const take = (token: string) => {
    if (tokens[at] !== token) return false;
    at += 1;
    return true;
  };
  const need = (token: string) => {
    if (!take(token)) throw new Error(`Expected ${token} ${tokens[at] ? `before ${tokens[at]}` : "at the end"} in ${formula}`);
  };

  const sum = (): number => {
    if ((depth += 1) > DEEPEST) throw new Error("That formula is nested too deeply");
    let value = product();
    for (;;) {
      if (take("+")) value += product();
      else if (take("-")) value -= product();
      else {
        depth -= 1;
        return value;
      }
    }
  };
  const product = (): number => {
    let value = sign();
    for (;;) {
      if (take("*")) value *= sign();
      else if (take("/")) value /= sign();
      else return value;
    }
  };
  const sign = (): number => {
    let isNegative = false;
    while (tokens[at] === "-" || tokens[at] === "+") isNegative = (tokens[at++] === "-") !== isNegative;
    const value = power();
    return isNegative ? -value : value;
  };
  const power = (): number => {
    let base = single();
    while (take("%")) base /= 100;
    if (!take("^") && !take("**")) return base;
    if ((depth += 1) > DEEPEST) throw new Error("That formula is nested too deeply");
    const result = base ** sign();
    depth -= 1;
    return result;
  };
  const single = (): number => {
    const token = tokens[at++];
    if (token === undefined) throw new Error(`${formula} ends too early`);
    if (/^[\d.]/.test(token)) return Number(token.replaceAll("_", ""));
    if (token === "(") {
      const value = sum();
      need(")");
      return value;
    }
    const value = known.get(token.toLowerCase());
    if (value !== undefined && tokens[at] !== "(") return value;
    const name = token.toLowerCase();
    if (!Object.hasOwn(FUNCTIONS, name)) throw new Error(`${token} isn’t known in ${formula}`);
    const { counts: [least, most], run } = FUNCTIONS[name];
    need("(");
    const values = [sum()];
    while (take(",")) values.push(sum());
    need(")");
    if (values.length < least || values.length > most) throw new Error(`${name} takes ${least === most ? least : `${least} to ${most}`} values`);
    return run(...values);
  };

  const result = sum();
  if (at < tokens.length) throw new Error(`${tokens[at]} doesn’t belong in ${formula}`);
  if (!Number.isFinite(result)) throw new Error(`${formula} has no answer`);
  return result;
}
