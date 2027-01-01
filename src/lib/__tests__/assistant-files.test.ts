import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createDriver } from "@/lib/assistant/drive";
import { describeFiles, forgetFiles, readFile, readPart, readText, type AttachedFile } from "@/lib/assistant/files";
import { hideNumbers } from "@/lib/assistant/hide-numbers";
import { toLines } from "@/lib/assistant/pdf-lines";
import type { AssistantMessage } from "@/lib/assistant/tools";
import type { BudgetContextType } from "@/lib/budget-context";
import { createDefaultPlan } from "@/lib/budget-plan";
import { EMPTY_SPENDING, type SpendingLog } from "@/lib/spending";

const CSV = `Date,Description,Amount
2026-11-02,LOBLAWS 12,-80.10
2026-11-03,Coffee Bar,-4.50
2026-11-03,Coffee Bar,-4.50
2026-11-05,PAYROLL ACME,2600.00`;
const attach = (name: string, text: string, ref = "f1"): AttachedFile => ({ ref, name, content: readText(name, text) });

describe("reading a file", () => {
  test("hides numbers in every cell of a CSV, in its name and in a statement", async () => {
    const text = "Card,Number,Amount\nVisa,4111111111111111,12.50\nVisa,4111 1111 1111 1111,12.50\nMe,046454286,3.00";
    const { name, content } = await readFile(new File([text], "4111111111111111.csv"));
    expect(name).toBe("…1111.csv");
    expect("lines" in content && content.lines.slice(1)).toEqual(["Visa | …1111 | 12.50", "Visa | …1111 | 12.50", "Me | [hidden] | 3.00"]);
    // The same pasted
    expect(hideNumbers(text)).not.toMatch(/4111|046454286/);
    expect(hideNumbers("1,234,567.89 and 12,500")).toBe("1,234,567.89 and 12,500");
  });

  test("says what to do with what it can't read", async () => {
    await expect(readFile(new File(["PK\u0003\u0004"], "report.docx"))).rejects.toThrow("PDF or CSV");
    await expect(readFile(new File([""], "empty.txt"))).rejects.toThrow("empty");
    await expect(readFile(new File(["a\u0000b"], "thing.bin"))).rejects.toThrow("can’t be read");
  });

  test("a bank export is summed up, and anything long comes in parts", () => {
    expect(describeFiles([attach("td.csv", CSV)])).toContain('f1 "td.csv": purchases from a bank, 4 lines, 2026-11-02 to 2026-11-05; $89.10 out, $2,600 in');
    const long = attach("report.txt", Array.from({ length: 2_000 }, (_, index) => `Line number ${index + 1} of it`).join("\n"));
    const first = readPart(long, {})!;
    expect(first.text!.length).toBeLessThanOrEqual(24_000);
    expect(readPart(long, { from: first.next })!.text).toStartWith(`${first.next}: `);
    expect(readPart(long, { find: "number 1999" })).toMatchObject({ text: "1999: Line number 1999 of it", found: 1 });
    expect(readPart(long, { from: 2_001 })).toBeNull();
  });

  test("pieces of a PDF become lines, with columns apart and numbers whole", () => {
    const piece = (str: string, x: number, y: number, width: number) => ({ str, width, height: 10, transform: [10, 0, 0, 10, x, y] });
    const lines = toLines([piece("80.10", 400, 700, 25), piece("NOV 2", 50, 700.5, 30), piece("LOB", 100, 700, 18), piece("LAWS", 118, 700, 24),
      piece("4111", 50, 680, 22), piece("1111", 75, 680, 22), piece("1111", 100, 680, 22), piece("1111", 125, 680, 22)]);
    expect(lines).toEqual(["NOV 2 | LOBLAWS | 80.10", "4111 1111 1111 1111"]);
    expect(lines.map(hideNumbers)[1]).toBe("…1111");
  });
});

describe("what goes along with a later question", () => {
  const ask = (id: string): AssistantMessage => ({ id, role: "user", parts: [{ type: "text", text: "?" }] });
  const read = (id: string, output: object): AssistantMessage => ({ id, role: "assistant", parts: [{ type: "tool-read_file", toolCallId: id, state: "output-available", input: { file: "f1" }, output: { did: "Read", ...output } }] });
  const sent = (messages: AssistantMessage[]) => JSON.stringify(forgetFiles(messages));

  test("is never what was read for an earlier one", () => {
    expect(sent([ask("1"), read("2", { text: "secret" })])).toContain("secret");
    const later = sent([ask("1"), read("2", { text: "secret" }), ask("3")]);
    expect(later).not.toContain("secret");
    expect(later).toContain("read_file again");
  });

  test("is at most four pictures, the latest ones", () => {
    const pictures = (name: string) => ({ pictures: [{ data: `${name}-a` }, { data: `${name}-b` }] });
    const all = sent([ask("1"), read("2", pictures("one")), read("3", pictures("two")), read("4", pictures("three"))]);
    expect(all).not.toContain("one-a");
    expect(all).toContain("two-a");
    expect(all).toContain("three-b");
  });
});

describe("adding purchases from it", () => {
  const plan = createDefaultPlan();
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  beforeAll(() => {
    Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { search: "", href: "http://x/" }, history: { pushState() {}, replaceState() {} }, dispatchEvent: () => true } });
  });
  afterAll(() => {
    if (before) Object.defineProperty(globalThis, "window", before);
    else Reflect.deleteProperty(globalThis, "window");
  });
  function setUp(files: AttachedFile[], start: SpendingLog = EMPTY_SPENDING) {
    let spending = start;
    const asked: string[][] = [];
    const driver = createDriver({
      budget: () => ({ state: plan, spending, updateSpending: (next: SpendingLog) => { spending = next; } }) as unknown as BudgetContextType,
      files: () => files, apply: (change) => change(), ask: async ({ lines }) => { asked.push(lines); return false; },
      isManual: () => isManual, page: () => "plan", wait: async () => {}, isStopped: () => false,
    });
    let isManual = false;
    return { driver, log: () => spending, asked, beManual: () => { isManual = true; } };
  }

  test("takes a whole export once, and both coffees of one day", async () => {
    const file = attach("td.csv", CSV);
    const { driver, log } = setUp([file]);
    const result = await driver.run("add_purchases", { file: "f1" });
    expect(result).toMatchObject({ did: "Added 4 purchases", added: 4, alreadyThere: 0, givenInAll: { spent: 89.1, moneyIn: 2_600 } });
    expect(log().transactions.find(({ label }) => label.startsWith("PAYROLL"))!.amount).toBe(-2_600);
    expect(describeFiles([file])).toContain("added already");
    expect(await driver.run("add_purchases", { file: "f1" })).toHaveProperty("problem");
    expect(log().transactions).toHaveLength(4);
  });

  test("lines read from a statement don't repeat the export, but may repeat each other", async () => {
    const { driver, log } = setUp([attach("td.csv", CSV), attach("statement.txt", "NOV 2 LOBLAWS 80.10", "f2")]);
    await driver.run("add_purchases", { file: "f1" });
    const fare = { on: "2026-11-08", shop: "Bus", amount: 3.35 };
    const result = await driver.run("add_purchases", { file: "f2", lines: [{ on: "2026-11-02", shop: "Loblaws Toronto", amount: 80.1 }, fare] });
    expect(result).toMatchObject({ added: 1, alreadyThere: 1, givenInAll: { spent: 83.45 } });
    // The next part of the same statement: another shop, the same day and amount
    expect(await driver.run("add_purchases", { file: "f2", lines: [{ ...fare, shop: "Parking" }] })).toMatchObject({ added: 1 });
    expect(log().transactions).toHaveLength(6);
  });

  test("asks in Manual, and refuses what can't be right", async () => {
    const { driver, log, asked, beManual } = setUp([attach("notes.txt", "hello")]);
    expect(await driver.run("add_purchases", { file: "f1" })).toHaveProperty("problem");
    expect(await driver.run("add_purchases", { lines: [{ on: "2099-01-01", shop: "x", amount: 1 }] })).toHaveProperty("problem");
    expect(await driver.run("read_file", { file: "f9" })).toHaveProperty("problem");
    beManual();
    expect(await driver.run("add_purchases", { lines: [{ on: "2026-11-02", shop: "Bakery", amount: 9 }] })).toMatchObject({ cancelled: true });
    expect(asked[0].join()).toContain("Bakery");
    expect(log().transactions).toHaveLength(0);
  });
});
