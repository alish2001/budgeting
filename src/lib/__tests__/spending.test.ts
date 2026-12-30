import { describe, expect, test } from "bun:test";
import { decodeBankFile, parseBankAmount, parseBankDate, readBankCsv } from "@/lib/bank-csv";
import { createHistory, historyReducer } from "@/lib/budget-context";
import { planFromSerialized, serializePlan } from "@/lib/budget-plan";
import { encodeBudget } from "@/lib/budget-serialization";
import { SAMPLE_PLAN } from "@/lib/sample-plan";
import {
  addRows,
  EMPTY_SPENDING,
  guessTarget,
  merchantKey,
  mergeSpending,
  normalizeSpending,
  NOT_SPENDING,
  sortTransaction,
  summarizeMonth,
} from "@/lib/spending";

const TODAY = "2026-12-29";
const read = (text: string) => readBankCsv(text, TODAY)?.rows;
const plan = planFromSerialized(SAMPLE_PLAN);
const itemId = (label: string) => plan.budgetItems.find((item) => item.label === label)!.id;
const row = (date: string, label: string, amount: number) => ({ date, label, amount });

describe("reading bank files", () => {
  test("no header, separate out and in columns", () => {
    expect(
      read(
        "12/03/2026,LOBLAWS #1029,84.20,,1915.80\n12/15/2026,PAYROLL ACME,,2700.00,4615.80\n12/16/2026,TTC,3.30,,4612.50",
      ),
    ).toEqual([
      row("2026-12-03", "LOBLAWS #1029", 84.2),
      row("2026-12-15", "PAYROLL ACME", -2700),
      row("2026-12-16", "TTC", 3.3),
    ]);
  });

  test("two description columns and a signed amount", () => {
    expect(
      read(
        '"Account Type","Account Number","Transaction Date","Cheque Number","Description 1","Description 2","CAD$","USD$"\n' +
          'Chequing,01234-5678901,12/3/2026,,"Contactless Interac purchase","NO FRILLS",-42.10,,\n' +
          "Chequing,01234-5678901,12/4/2026,,PAYROLL DEPOSIT,ACME,2700.00,,",
      ),
    ).toEqual([
      row("2026-12-03", "Contactless Interac purchase NO FRILLS", 42.1),
      row("2026-12-04", "PAYROLL DEPOSIT ACME", -2700),
    ]);
  });

  test("a preamble before the header, and dates without separators", () => {
    expect(
      read(
        "Following data is valid as of 20261229\n\nFirst Bank Card,Transaction Type,Date Posted, Transaction Amount,Description\n\n'500766',DEBIT,20261203,-12.5,[PR]TIM HORTONS\n'500766',CREDIT,20261204,100.0,[CK]DEPOSIT\n'500766',DEBIT,20261205,-8,[PR]METRO",
      ),
    ).toEqual([
      row("2026-12-03", "[PR]TIM HORTONS", 12.5),
      row("2026-12-04", "[CK]DEPOSIT", -100),
      row("2026-12-05", "[PR]METRO", 8),
    ]);
  });

  test("a credit card, where purchases are positive", () => {
    expect(
      read("Date,Description,Amount\n01 Dec 2026,SPOTIFY,11.99\n02 Dec 2026,PAYMENT RECEIVED - THANK YOU,-500.00\n03 Dec 2026,SHELL,60.00"),
    ).toEqual([
      row("2026-12-01", "SPOTIFY", 11.99),
      row("2026-12-02", "PAYMENT RECEIVED - THANK YOU", -500),
      row("2026-12-03", "SHELL", 60),
    ]);
  });

  test("unsigned amounts with a debit or credit column", () => {
    expect(
      read("Date,Description,Type of Transaction,Amount\n2026-12-01,RENT,Debit,1850.00\n2026-12-02,PAY,Credit,2700.00")!.map(
        ({ amount }) => amount,
      ),
    ).toEqual([1850, -2700]);
  });

  test("pending lines are left for the next file", () => {
    expect(
      read("Date,Description,Status,Amount\n2026-12-01,A SHOP,posted,-5.00\n2026-12-02,B SHOP,pending,-6.00"),
    ).toHaveLength(1);
  });

  test("day-first dates, when the file gives them away", () => {
    expect(read("Date;Description;Montant\n03/12/2026;ÉPICERIE;-1 234,56\n25/12/2026;CADEAU;-20,00")).toEqual([
      row("2026-12-03", "ÉPICERIE", 1234.56),
      row("2026-12-25", "CADEAU", 20),
    ]);
  });

  test("anything else is refused", () => {
    expect(read("")).toBeUndefined();
    expect(read('{"app":"oversight"}')).toBeUndefined();
    expect(read("name,colour\napple,red")).toBeUndefined();
  });

  test("amounts, dates and older accents", () => {
    expect(["(12.00)", "$1,234.56", "12.00-", "−3.5", "1,234", "abc", ""].map(parseBankAmount)).toEqual([
      -12, 1234.56, -12, -3.5, 1234, null, null,
    ]);
    expect(parseBankDate("Feb 30, 2026")).toBeNull();
    expect(parseBankDate("Dec. 3, 2026")).toBe("2026-12-03");
    expect(decodeBankFile(new Uint8Array([0x63, 0x61, 0x66, 0xe9]).buffer)).toBe("café");
  });
});

describe("sorting purchases", () => {
  test("branches and card prefixes are the same shop, people aren’t the same transfer", () => {
    expect(merchantKey("POS PURCHASE LOBLAWS TORONTO #1029")).toBe(merchantKey("LOBLAWS TORONTO 44"));
    expect(merchantKey("SQ *BLUE BOTTLE")).toBe("blue bottle");
    expect(merchantKey("E-TRANSFER SENT SAM")).not.toBe(merchantKey("E-TRANSFER SENT ALEX"));
  });

  test("guesses come from the plan’s own names", () => {
    expect(guessTarget(plan, "LOBLAWS #1029")).toBe(itemId("Groceries"));
    expect(guessTarget(plan, "UBER* EATS")).toBe(itemId("Dining out"));
    expect(guessTarget(plan, "UBER *TRIP")).toBe(itemId("Transit"));
    // "Presto" has "resto" in it
    expect(guessTarget(plan, "PRESTO FARE/QYFK")).toBe(itemId("Transit"));
    expect(guessTarget(plan, "RENT DECEMBER")).toBe(itemId("Rent"));
    expect(guessTarget(plan, "ENTERPRISE RENT-A-CAR")).toBe(itemId("Travel"));
    expect(guessTarget(plan, "ACME WIDGETS")).toBeUndefined();
  });

  test("importing overlapping files counts nothing twice, but keeps real repeats", () => {
    const coffee = row("2026-12-03", "TIM HORTONS", 2.5);
    const first = addRows(EMPTY_SPENDING, plan, [coffee, coffee]);
    expect(first.added).toHaveLength(2);
    const second = addRows(first.log, plan, [coffee, coffee, row("2026-12-04", "TIM HORTONS", 2.5)]);
    expect(second.duplicates).toBe(2);
    expect(second.log.transactions).toHaveLength(3);
  });

  test("a shop is remembered, for old and new purchases", () => {
    const { log } = addRows(EMPTY_SPENDING, plan, [row("2026-12-01", "ACME WIDGETS", 10), row("2026-12-02", "ACME WIDGETS", 20)]);
    const sorted = sortTransaction(log, plan, log.transactions[0].id, itemId("Hobbies"), "merchant");
    const later = addRows(sorted, plan, [row("2026-12-09", "ACME WIDGETS", 5)]).log;
    expect(later.transactions.every(({ target }) => target === itemId("Hobbies"))).toBe(true);

    const one = sortTransaction(log, plan, log.transactions[0].id, itemId("Hobbies"), "one");
    expect(one.transactions[1].target).toBeUndefined();
    expect(one.rules).toEqual({});
  });
});

describe("a month against the plan", () => {
  const { log } = addRows(EMPTY_SPENDING, plan, [
    row("2026-12-01", "RENT", 1850),
    row("2026-12-03", "LOBLAWS", 0.1),
    row("2026-12-03", "LOBLAWS", 0.2),
    row("2026-12-05", "ACME WIDGETS", 40),
    row("2026-12-06", "PAYROLL", -2700),
    row("2026-12-07", "VISA PAYMENT", 600),
    row("2026-12-08", "INVESTMENTS", 700),
    row("2026-11-30", "LOBLAWS", 99),
  ]);

  test("counts spending only, once", () => {
    const month = summarizeMonth(plan, log, "2026-12");
    expect(month.planned).toBe(3524);
    expect(month.spent).toBe(1890.3);
    expect(month.unsorted.map(({ label, total }) => [label, total])).toEqual([["ACME WIDGETS", 40]]);
    expect(month.notSpending.map(({ label }) => label)).toEqual(["PAYROLL"]);
    expect(month.transfers.map(({ label }) => label)).toEqual(["VISA PAYMENT"]);
    expect(month.groups.find(({ label }) => label === "Savings")!.actual).toBe(700);
    expect(month.byDay).toHaveLength(32);
    expect(month.byDay[31]).toBe(1890.3);
    expect(month.byDay[2]).toBe(1850);
  });

  test("a refund takes its shop’s total down", () => {
    const refunded = addRows(
      sortTransaction(log, plan, log.transactions[3].id, itemId("Hobbies"), "merchant"),
      plan,
      [row("2026-12-10", "ACME WIDGETS", -15)],
    ).log;
    expect(summarizeMonth(plan, refunded, "2026-12").spent).toBe(1875.3);
  });

  test("still sorted after a saved plan is opened with new ids, or an item is deleted", () => {
    const reopened = planFromSerialized(serializePlan(plan));
    expect(reopened.budgetItems[0].id).not.toBe(plan.budgetItems[0].id);
    const month = summarizeMonth(reopened, log, "2026-12");
    expect(month.spent).toBe(1890.3);
    expect(month.unsorted).toHaveLength(1);

    const without = { ...plan, budgetItems: plan.budgetItems.filter(({ label }) => label !== "Groceries") };
    const needs = summarizeMonth(without, log, "2026-12").groups.find(({ label }) => label === "Needs")!;
    expect(needs.actual).toBe(1850.3);
  });

  test("RRSP taken off a salary isn’t expected at the bank", () => {
    const withPay = {
      ...plan,
      budgetItems: [
        ...plan.budgetItems,
        { id: "r", label: "RRSP", amount: 600, categoryId: null, sortOrder: 9, fromPay: { incomeId: "x", part: "own" as const } },
      ],
    };
    expect(summarizeMonth(withPay, log, "2026-12").planned).toBe(3524);
  });
});

describe("where it’s kept", () => {
  const { log } = addRows(EMPTY_SPENDING, plan, [row("2026-12-01", "RENT", 1850)]);
  const start = () => createHistory({ currentPlan: plan, savedBudgets: [], revision: 3, spending: EMPTY_SPENDING });
  const update = { type: "UPDATE_SPENDING", spending: log, label: "Imported", announce: true } as const;

  test("paging in another month keeps an assistant run undoable without deleting the new month", () => {
    let state = historyReducer(start(), { type: "BEGIN_RUN", id: "assistant", label: "Import" });
    state = historyReducer(state, update);
    const older = { ...log.transactions[0], id: "older", date: "2026-11-01" };
    const spending = { ...log, transactions: [...log.transactions, older] };
    state = historyReducer(state, { type: "HYDRATE", storeState: { ...state.store, spending }, extend: true });
    expect(state.past.at(-1)?.runId).toBe("assistant");
    state = historyReducer(state, { type: "END_RUN" });
    state = historyReducer(state, { type: "UNDO" });
    expect(state.store.spending?.transactions).toEqual([older]);
    state = historyReducer(state, { type: "REDO" });
    expect(state.store.spending?.transactions).toEqual(spending.transactions);
  });

  test("never in a share link or saved plan", () => {
    const { store } = historyReducer(start(), update);
    expect(store.currentPlan).toBe(plan);
    expect(store.revision).toBe(4);
    expect(encodeBudget(store.currentPlan)).toBe(encodeBudget(plan));
    expect(JSON.stringify(serializePlan(store.currentPlan, { includePrivate: true }))).not.toContain("2026-12-01");
  });

  test("undo and redo, in step with the plan", () => {
    let state = historyReducer(start(), update);
    state = historyReducer(state, { type: "CLEAR_ALL" });
    expect(state.store.spending).toBe(log);
    state = historyReducer(state, { type: "UNDO" });
    state = historyReducer(state, { type: "UNDO" });
    expect(state.store.spending).toBe(EMPTY_SPENDING);
    state = historyReducer(state, { type: "REDO" });
    expect(state.store.spending).toBe(log);
  });

  test("restoring a backup adds what’s missing, once", () => {
    const later = addRows(log, plan, [row("2026-12-05", "LOBLAWS", 30)]).log;
    const elsewhere = addRows(EMPTY_SPENDING, plan, [row("2026-12-01", "RENT", 1850), row("2026-12-06", "TTC", 3)]).log;
    const merged = mergeSpending(later, elsewhere);
    expect(merged.transactions.map(({ label }) => label)).toEqual(["RENT", "LOBLAWS", "TTC"]);
    expect(mergeSpending(undefined, later).transactions).toEqual(later.transactions);
  });

  test("stored junk is ignored", () => {
    expect(normalizeSpending(null)).toEqual(EMPTY_SPENDING);
    expect(normalizeSpending({ transactions: [{ id: 1 }, log.transactions[0]], rules: { a: 2 } })).toEqual({
      transactions: [log.transactions[0]],
      rules: {},
      names: {},
    });
  });

  test("not spending survives a round trip", () => {
    const skipped = sortTransaction(log, plan, log.transactions[0].id, NOT_SPENDING, "one");
    expect(summarizeMonth(plan, normalizeSpending(JSON.parse(JSON.stringify(skipped))), "2026-12").spent).toBe(0);
  });
});
