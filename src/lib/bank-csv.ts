/**
 * Reads the CSV files banks offer for download. There is no standard: some have
 * no header, some use two columns for money out and in, and credit cards often
 * show purchases as positive where bank accounts show them as negative.
 */

export interface BankRow {
  /** YYYY-MM-DD */
  date: string;
  label: string;
  /** Positive is money spent, negative is money in. */
  amount: number;
}

export interface BankFile {
  rows: BankRow[];
  /** Lines that looked like transactions but couldn't be read. */
  unreadable: number;
}

/** Split CSV text into cells, honouring quotes. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const separator = guessSeparator(clean);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let isQuoted = false;

  const endRow = () => {
    row.push(cell.trim());
    if (row.some((value) => value !== "")) rows.push(row);
    row = [];
    cell = "";
  };

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (isQuoted) {
      if (char !== '"') cell += char;
      else if (clean[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else isQuoted = false;
    } else if (char === '"' && cell.trim() === "") {
      cell = "";
      isQuoted = true;
    } else if (char === separator) {
      row.push(cell.trim());
      cell = "";
    } else if (char === "\n") endRow();
    else if (char !== "\r") cell += char;
  }
  endRow();
  return rows;
}

function guessSeparator(text: string): string {
  const start = text.split("\n", 12).join("\n");
  const count = (separator: string) => start.split(separator).length;
  return [";", "\t"].reduce((best, next) => (count(next) > count(best) ? next : best), ",");
}

/** A signed amount, or null. Accepts $1,234.56, (12.00), 12.00- and 1 234,56. */
export function parseBankAmount(input: string): number | null {
  let text = input.replace(/[\s\u00A0\u202F$]|CAD|USD/gi, "").replace(/−/g, "-");
  if (!text) return null;
  const isNegative = /^\(.*\)$/.test(text) || /^-|-$/.test(text);
  text = text.replace(/[()+-]/g, "");
  if (/,\d{2}$/.test(text) && !text.includes(".")) text = text.replace(",", ".");
  text = text.replace(/,(?=\d{3}(?:\D|$))/g, "");
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const value = Math.round(Number(text) * 100) / 100;
  return isNegative ? -value : value;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

type DayOrder = "month-first" | "day-first";

function toIso(year: number, month: number, day: number): string | null {
  const fullYear = year < 100 ? 2000 + year : year;
  const date = new Date(Date.UTC(fullYear, month - 1, day));
  const isReal =
    fullYear > 1970 && fullYear < 2200 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return isReal ? date.toISOString().slice(0, 10) : null;
}

export function parseBankDate(input: string, order: DayOrder = "month-first"): string | null {
  const text = input.trim().replace(/[T ]\d{1,2}:\d{2}.*$/, "");
  let match = text.match(/^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})$/);
  if (match) return toIso(Number(match[1]), Number(match[2]), Number(match[3]));

  match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/);
  if (match) {
    const [first, second, year] = match.slice(1).map(Number);
    return order === "month-first" ? toIso(year, first, second) : toIso(year, second, first);
  }

  const words = text.toLowerCase().split(/[\s,./-]+/).filter(Boolean);
  if (words.length !== 3) return null;
  const monthAt = words.findIndex((word) => MONTHS.includes(word.slice(0, 3)));
  const numbers = words.filter((_, index) => index !== monthAt).map(Number);
  if (monthAt === -1 || numbers.some(Number.isNaN)) return null;
  const [day, year] = numbers[0] > 31 ? [numbers[1], numbers[0]] : numbers;
  return toIso(year, MONTHS.indexOf(words[monthAt].slice(0, 3)) + 1, day);
}

/** 03/04 could be either way round, so let the rest of the file decide. */
function guessDayOrder(dates: string[], today: string): DayOrder {
  const readable = (order: DayOrder) =>
    dates.filter((date) => {
      const parsed = parseBankDate(date, order);
      return parsed !== null && parsed <= today;
    }).length;
  return readable("day-first") > readable("month-first") ? "day-first" : "month-first";
}

interface Columns {
  date: number;
  labels: number[];
  /** Either one signed column… */
  amount?: number;
  /** …or one for each direction. */
  out?: number;
  in?: number;
  /** Says DEBIT or CREDIT. */
  direction?: number;
  status?: number;
}

const HEADER = {
  date: /^(?:transaction |trans\.? |posted |posting )?date(?: posted| de l.op.ration)?$/i,
  out: /^(?:debits?|withdrawals?|money out|paid out|retraits?|d[ée]bits?)\b/i,
  in: /^(?:credits?|deposits?|money in|paid in|d[ée]p[ôo]ts?|cr[ée]dits?)\b/i,
  amount: /^(?:(?:transaction )?amount|montant|cad ?\$|value)\b|^cad\$$/i,
  label: /description|merchant|payee|^name$|^memo$|^details$|libell/i,
  direction: /type|^details$/i,
  status: /^status$/i,
};

function columnsFromHeader(header: string[]): Columns | null {
  const find = (pattern: RegExp) => {
    const index = header.findIndex((cell) => pattern.test(cell));
    return index === -1 ? undefined : index;
  };
  const date = find(HEADER.date);
  const money = {
    amount: find(HEADER.amount),
    out: find(HEADER.out),
    in: find(HEADER.in),
  };
  if (date === undefined || (money.amount === undefined && money.out === undefined)) return null;

  const labels = header.flatMap((cell, index) => (HEADER.label.test(cell) ? [index] : []));
  const described = labels.filter((index) => !/^(?:details|memo)$/i.test(header[index]));
  return {
    date,
    labels: described.length > 0 ? described : labels,
    ...(money.amount === undefined ? { out: money.out, in: money.in } : { amount: money.amount }),
    direction: find(HEADER.direction),
    status: find(HEADER.status),
  };
}

/** Without a header, tell columns apart by what is in them. */
function columnsFromContent(rows: string[][]): Columns | null {
  const width = Math.max(...rows.map((row) => row.length));
  const indexes = Array.from({ length: width }, (_, index) => index);
  const share = (index: number, test: (cell: string) => boolean) =>
    rows.filter((row) => test(row[index] ?? "")).length / rows.length;

  const isDate = (cell: string) => parseBankDate(cell) !== null || parseBankDate(cell, "day-first") !== null;
  const date = indexes.find((index) => share(index, isDate) >= 0.8);
  if (date === undefined) return null;

  // Reference and card numbers have no cents, so they aren't amounts.
  const money = indexes.filter(
    (index) =>
      index !== date &&
      share(index, (cell) => cell === "" || parseBankAmount(cell) !== null) >= 0.95 &&
      rows.some((row) => /[.,]\d{2}\D*$/.test(row[index] ?? "")),
  );
  if (money.length === 0) return null;

  const labels = indexes.filter(
    (index) => index !== date && !money.includes(index) && share(index, (cell) => /[a-z]{2}/i.test(cell)) >= 0.5,
  );
  if (labels.length === 0) return null;
  const length = (index: number) => rows.reduce((sum, row) => sum + (row[index] ?? "").length, 0);
  const label = labels.reduce((best, next) => (length(next) > length(best) ? next : best));

  const [first, second] = money;
  const takesTurns =
    second !== undefined &&
    rows.filter((row) => Boolean(row[first]) !== Boolean(row[second])).length / rows.length >= 0.9;
  return { date, labels: [label], ...(takesTurns ? { out: first, in: second } : { amount: first }) };
}

/** Transactions in a bank's CSV, or null if it doesn't look like one. */
export function readBankCsv(text: string, today = localToday()): BankFile | null {
  const table = parseCsv(text);
  if (table.length === 0) return null;

  let columns: Columns | null = null;
  let body = table;
  for (let index = 0; index < Math.min(table.length, 15) && !columns; index += 1) {
    columns = columnsFromHeader(table[index]);
    if (columns) body = table.slice(index + 1);
  }
  columns ??= columnsFromContent(table);
  if (!columns) return null;

  const { date, labels, amount, out, in: moneyIn, direction, status } = columns;
  const order = guessDayOrder(body.map((row) => row[date] ?? ""), today);
  const read = (row: string[], index: number | undefined) =>
    index === undefined ? null : parseBankAmount(row[index] ?? "");

  let unreadable = 0;
  const rows: (BankRow & { direction: string })[] = [];
  for (const row of body) {
    // The same purchase comes back under another name once it's final.
    if (status !== undefined && /pending|en attente/i.test(row[status] ?? "")) continue;
    const parsedDate = parseBankDate(row[date] ?? "", order);
    const value =
      amount !== undefined
        ? read(row, amount)
        : Math.abs(read(row, out) ?? 0) - Math.abs(read(row, moneyIn) ?? 0);
    if (parsedDate === null || value === null) {
      unreadable += 1;
      continue;
    }
    if (value === 0) continue;
    const label = [...new Set(labels.map((index) => row[index] ?? "").filter(Boolean))]
      .join(" ")
      .replace(/\s+/g, " ")
      .slice(0, 120);
    rows.push({
      date: parsedDate,
      label: label || "No description",
      amount: value,
      direction: direction === undefined ? "" : (row[direction] ?? ""),
    });
  }
  if (rows.length === 0) return null;

  if (amount !== undefined) {
    const negatives = rows.filter((row) => row.amount < 0).length;
    const saysDebit = rows.some((row) => /^debit$/i.test(row.direction));
    for (const row of rows) {
      if (negatives === 0 && saysDebit) {
        if (/^credit$/i.test(row.direction)) row.amount = -row.amount;
      } else if (negatives * 2 >= rows.length) {
        // People buy more often than they get paid, so the commoner sign is spending.
        row.amount = -row.amount;
      }
    }
  }

  return { rows: rows.map(({ date, label, amount }) => ({ date, label, amount })), unreadable };
}

/** Some banks still write accents the old way. */
export function decodeBankFile(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function localToday(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
