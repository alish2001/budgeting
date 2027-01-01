import { hideNumbers } from "@/lib/assistant/hide-numbers";
import { quote } from "@/lib/assistant/look";
import type { AssistantMessage } from "@/lib/assistant/tools";
import { decodeBankFile, parseCsv, readBankCsv, type BankFile } from "@/lib/bank-csv";
import { formatMoney } from "@/lib/utils";

/**
 * Files someone gives the assistant. They are read in the browser and stay in its memory
 * until a new conversation: nothing is uploaded or kept. The AI first hears what a file is,
 * and gets a part of it only when it asks (`read_file`). Text has identifying numbers hidden
 * before it gets here; a picture can't, which the person is told before sending it.
 */

/** JPEG, as base64. */
export interface Picture {
  data: string;
}

export type FileContent =
  /** `bank` when it's a list of purchases that the page can import by itself. */
  | { kind: "table" | "text"; lines: string[]; bank?: BankFile }
  /** `scans` are the pages without any text, which are left out. */
  | { kind: "pdf"; lines: string[]; pages: number; scans: number[] }
  | { kind: "pictures"; pictures: Picture[]; pages: number };

export interface ReadFile {
  name: string;
  content: FileContent;
}

export interface AttachedFile extends ReadFile {
  /** What the model calls it: f1. */
  ref: string;
  isImported?: boolean;
}

/** Something to tell the person about a file. */
export class FileProblem extends Error {}

export const MOST_FILES = 8;
const MOST_TEXT_BYTES = 5_000_000;
const MOST_OTHER_BYTES = 25_000_000;
const LONGEST_LINE = 1_000;
/** Of text, in one go. About 7,000 tokens. */
const PART = 24_000;
const PICTURES_AT_ONCE = 2;
/** What one question may carry. The server allows little more. */
const MOST_TEXT_SENT = 120_000;
export const MOST_PICTURES_SENT = 4;

/** iPhones grey out CSV files unless plain text is allowed as well. */
export const ACCEPTED = ".csv,.tsv,.txt,.pdf,text/csv,text/comma-separated-values,application/vnd.ms-excel,text/plain,application/pdf,image/*";

/** One line of a file as the AI may see it. */
const clean = (line: string) => line.replace(/[<>\u0000-\u0008\u000b-\u001f]+/g, " ").trimEnd().slice(0, LONGEST_LINE);

/** All of it at once: what a number is can be on the line above, or at the top of its column. */
const withoutBlanks = (lines: string[]) => hideNumbers(lines.join("\n")).split("\n").map(clean).filter((line) => line.trim() !== "");

function decode(bytes: ArrayBuffer): string {
  const [first, second] = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (first === 0xff && second === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return decodeBankFile(bytes);
}

export function readText(name: string, text: string): FileContent {
  const bank = readBankCsv(text) ?? undefined;
  const isTable = bank !== undefined || /\.(?:csv|tsv)$/i.test(name);
  // Each cell by itself: a comma before a number would make an account look like an amount
  const lines = withoutBlanks(isTable ? parseCsv(text).map((cells) => cells.map((cell) => hideNumbers(cell.replace(/\s+/g, " "))).join(" | ")) : text.split(/\r?\n/));
  if (lines.length === 0) throw new FileProblem("It’s empty.");
  return { kind: isTable ? "table" : "text", lines, bank };
}

/** Reads a file where it is. Throws a `FileProblem` that says what to do instead. */
export async function readFile(file: File): Promise<ReadFile> {
  const name = hideNumbers(file.name);
  const isPicture = file.type.startsWith("image/") || /\.(?:jpe?g|png|webp|heic|heif)$/i.test(file.name);
  if (file.size > MOST_OTHER_BYTES) throw new FileProblem("It’s too large. 25 MB is the most.");
  if (isPicture) {
    const { takePicture } = await import("@/lib/assistant/pictures");
    return { name, content: { kind: "pictures", pictures: [await takePicture(file)], pages: 1 } };
  }
  const bytes = await file.arrayBuffer();
  const start = new TextDecoder("latin1").decode(bytes.slice(0, 1024));
  if (start.includes("%PDF-")) {
    const { readPdf } = await import("@/lib/assistant/pdf");
    const content = await readPdf(bytes);
    return { name, content: content.kind === "pdf" ? { ...content, lines: withoutBlanks(content.lines) } : content };
  }
  if (start.startsWith("PK") || start.startsWith("\u00d0\u00cf\u0011\u00e0")) throw new FileProblem("Word and Excel files can’t be read yet. Save it as a PDF or CSV first.");
  if (file.size > MOST_TEXT_BYTES) throw new FileProblem("It’s too large. 5 MB is the most for text.");
  const text = decode(bytes);
  if (text.includes("\u0000")) throw new FileProblem("This kind of file can’t be read. Use a CSV, PDF, text file or photo.");
  return { name, content: readText(file.name, text) };
}

const count = (many: number, one: string) => `${many.toLocaleString("en-US")} ${one}${many === 1 ? "" : "s"}`;

export function sumBank({ rows }: Pick<BankFile, "rows">) {
  const days = rows.map(({ date }) => date).sort();
  const sum = (sign: 1 | -1) => Math.round(rows.reduce((total, { amount }) => total + Math.max(0, amount * sign), 0) * 100) / 100;
  return { spent: sum(1), moneyIn: sum(-1), first: days[0], last: days[days.length - 1] };
}

/** For the person, under the file's name. */
export function describeContent(content: FileContent): string {
  if (content.kind === "pictures") return content.pages > 1 ? `Scan, ${count(content.pages, "page")}` : "Picture";
  if (content.kind === "pdf") return count(content.pages, "page");
  return content.bank ? count(content.bank.rows.length, "transaction") : count(content.lines.length, "line");
}

function describeFile({ ref, name, content, isImported }: AttachedFile): string {
  const title = `${ref} ${quote(name)}`;
  if (content.kind === "pictures") return `${title}: ${content.pages > 1 ? `a scan, ${count(content.pages, "page")} as pictures${content.pictures.length < content.pages ? `, only the first ${content.pictures.length} can be read` : ""}` : "a picture"}`;
  if (content.kind !== "pdf" && content.bank) {
    const { spent, moneyIn, first, last } = sumBank(content.bank);
    const largest = [...content.bank.rows].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 4);
    return [
      `${title}: purchases from a bank, ${count(content.bank.rows.length, "line")}, ${first} to ${last}`,
      `${formatMoney(spent)} out, ${formatMoney(moneyIn)} in`,
      `largest ${largest.map(({ label, amount }) => `${quote(hideNumbers(label))} ${formatMoney(Math.abs(amount))} ${amount < 0 ? "in" : "out"}`).join(", ")}`,
      isImported ? "added already" : "not added yet",
    ].join("; ");
  }
  const about = content.kind === "pdf"
    ? `PDF, ${count(content.pages, "page")}${content.scans.length > 0 ? ` (page ${content.scans.slice(0, 20).join(", ")} only a picture, left out)` : ""}`
    : content.kind === "table" ? "table" : "text";
  return `${title}: ${about}, ${count(content.lines.length, "line")}, begins ${content.lines.slice(0, 3).map(quote).join(" ")}${isImported ? "; purchases from it were added" : ""}`;
}

/** What the model hears with every question, whatever the size of the files. */
export const describeFiles = (files: AttachedFile[]): string =>
  files.length === 0 ? "" : `\nFiles the person attached, oldest first. read_file gives what’s in them:\n${files.map(describeFile).join("\n")}`;

export interface Part {
  /** "12: …" a line. */
  text?: string;
  pictures?: Picture[];
  from: number;
  of: number;
  /** Where to go on. */
  next?: number;
  found?: number;
}

/** A piece of a file, small enough to read at once. Null when there's nothing there. */
export function readPart({ content }: ReadFile, { from = 1, find }: { from?: number; find?: string }): Part | null {
  if (content.kind === "pictures") {
    const pictures = content.pictures.slice(from - 1, from - 1 + PICTURES_AT_ONCE);
    const next = from + pictures.length;
    return pictures.length === 0 ? null : { pictures, from, of: content.pages, ...(next <= content.pictures.length && { next }) };
  }
  const words = (find ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const numbered = content.lines.map((line, index) => ({ line, number: index + 1 }));
  const wanted = words.length === 0 ? numbered : numbered.filter(({ line }) => words.every((word) => line.toLowerCase().includes(word)));
  const rest = wanted.filter(({ number }) => number >= from);
  const taken: string[] = [];
  let size = 0;
  for (const { line, number } of rest) {
    const said = `${number}: ${line}`;
    if (size + said.length > PART) break;
    size += said.length + 1;
    taken.push(said);
  }
  if (taken.length === 0) return null;
  return {
    text: taken.join("\n"), from: rest[0].number, of: content.lines.length,
    ...(taken.length < rest.length && { next: rest[taken.length].number }), ...(words.length > 0 && { found: wanted.length }),
  };
}

const AGAIN = "Left out here to keep it short. Use read_file again if it’s needed.";

/**
 * What was read for earlier questions doesn't go along again, and neither do the lines that
 * were added from it. That keeps later questions as cheap as if there had been no file.
 */
export function forgetFiles(messages: AssistantMessage[]): AssistantMessage[] {
  const latest = messages.findLastIndex(({ role }) => role === "user");
  let text = MOST_TEXT_SENT;
  let pictures = MOST_PICTURES_SENT;
  return messages.map((message, index) => ({ message, index })).reverse().map(({ message, index }) => {
    const isEarlier = index < latest;
    if (!message.parts.some(({ type }) => type === "tool-read_file" || type === "tool-add_purchases")) return message;
    const parts = [...message.parts].reverse().map((part) => {
      if (part.type === "tool-add_purchases" && isEarlier && part.state === "output-available") return { ...part, input: { file: part.input.file } };
      if (part.type !== "tool-read_file" || part.state !== "output-available") return part;
      const { text: lines, pictures: seen, ...rest } = part.output as unknown as Part & { did: string };
      const size = lines?.length ?? 0;
      const many = seen?.length ?? 0;
      if (size + many === 0) return part;
      if (!isEarlier && size <= text && many <= pictures) {
        text -= size;
        pictures -= many;
        return part;
      }
      return { ...part, output: { ...rest, note: AGAIN } };
    });
    return { ...message, parts: parts.reverse() } as AssistantMessage;
  }).reverse();
}
