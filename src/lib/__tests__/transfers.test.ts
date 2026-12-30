import { describe, expect, test } from "bun:test";
import { createDefaultPlan, getSavingsTotal, getSubtreeItemTotal, getTotalBudgeted, isSavingsCategory } from "@/lib/budget-plan";
import { layoutFlow } from "@/lib/flow-layout";
import { describePurchases } from "@/lib/purchases";
import {
  addRows, EMPTY_SPENDING, NOT_SPENDING, normalizeSpending, removeTransactions, sortTransaction, summarizeMonth, TRANSFER, transferWith,
  type SpendingLog, type Transaction,
} from "@/lib/spending";
import { findOtherSides, getMoves, linkNewTransfers, linkTransactions, unlinkTransaction } from "@/lib/transfers";
import type { BudgetPlan } from "@/types/budget";

const plan: BudgetPlan = createDefaultPlan();
const [needs, wants] = plan.categories;
plan.budgetItems = [
  { id: "food", label: "Food", amount: 500, categoryId: needs.id, sortOrder: 0 },
  { id: "visa", label: "Visa", amount: 0, categoryId: null, sortOrder: 0, debt: { balance: 900, annualRate: 0 } },
];
const line = (id: string, amount: number, rest: Partial<Transaction> = {}): Transaction => ({ id, date: "2026-12-10", label: id, amount, ...rest });
const logOf = (...transactions: Transaction[]): SpendingLog => ({ ...EMPTY_SPENDING, transactions, accounts: { a: "Chequing", b: "Card" } });
const linkAll = (...transactions: Transaction[]) => linkNewTransfers(logOf(...transactions), () => true).transactions;
const out = (rest: Partial<Transaction> = {}) => line("out", 500, { account: "a", target: TRANSFER, ...rest });
const into = (rest: Partial<Transaction> = {}) => line("in", -500, { account: "b", ...rest });

describe("finding the other side", () => {
  const isLinked = (...transactions: Transaction[]) => linkAll(...transactions).some(({ link }) => link);

  test("one marked side is enough, and marks the other", () => {
    const [one, two] = linkAll(out(), into({ date: "2026-12-13", target: NOT_SPENDING }));
    expect(one.link).toBeDefined();
    expect(two).toMatchObject({ link: one.link, target: TRANSFER });
  });

  test("a label can say so when nobody did, unless it could be a payment to someone", () => {
    expect(isLinked(out({ target: undefined, label: "TFR-TO 1234" }), into())).toBe(true);
    expect(isLinked(out({ target: undefined }), into({ label: "PAYMENT - THANK YOU" }))).toBe(true);
    expect(isLinked(out({ target: undefined, label: "INTERAC E-TRANSFER" }), into())).toBe(false);
    expect(isLinked(out({ target: undefined }), into())).toBe(false);
  });

  test("not in the same account, too far apart, without an account, or already sorted", () => {
    expect(isLinked(out(), into({ account: "a" }))).toBe(false);
    expect(isLinked(out(), into({ date: "2026-12-20" }))).toBe(false);
    expect(isLinked(out(), into({ account: undefined }))).toBe(false);
    expect(isLinked(out(), into({ target: "food" }))).toBe(false);
    expect(isLinked(out(), into({ category: "Refunds" }))).toBe(false);
    expect(isLinked(out(), into({ amount: -500.01 }))).toBe(false);
  });

  test("the closest wins, each side is used once, and old pairs aren't tried again", () => {
    const linked = linkAll(out(), into({ id: "late", date: "2026-12-13" }), into({ id: "same day" }));
    expect(linked.find(({ id }) => id === "same day")!.link).toBe(linked[0].link);
    expect(linked.find(({ id }) => id === "late")!.link).toBeUndefined();
    expect(linkNewTransfers(logOf(out(), into()), () => false).transactions.some(({ link }) => link)).toBe(false);
  });
});

describe("by hand", () => {
  test("linking, unlinking, counting one side and removing one", () => {
    const start = logOf(out({ target: "food" }), into());
    expect(findOtherSides(start, start.transactions[0]).map(({ id }) => id)).toEqual(["in"]);
    const linked = linkTransactions(start, ["out", "in"]);
    expect(linked.transactions.map(({ target }) => target)).toEqual([TRANSFER, TRANSFER]);
    expect(findOtherSides(linked, linked.transactions[0])).toEqual([]);
    expect(unlinkTransaction(linked, "in").transactions).toEqual(start.transactions.map((entry) => ({ ...entry, target: TRANSFER })));
    const counted = sortTransaction(linked, plan, "out", "food", "one");
    expect(counted.transactions.some(({ link }) => link)).toBe(false);
    expect(summarizeMonth(plan, counted, "2026-12").spent).toBe(500);
    expect(removeTransactions(linked, new Set(["in"])).transactions[0].link).toBeUndefined();
    expect(normalizeSpending(JSON.parse(JSON.stringify(linked)))).toEqual(linked);
  });

  test("a whole imported category at once, but not a shop sorted elsewhere", () => {
    const category = "Investment transfers";
    const log = logOf(line("one", 5, { category, target: "food" }), line("two", 6, { category, target: "food" }), line("three", 7, { category, target: wants.id }));
    const sorted = sortTransaction(log, plan, "one", TRANSFER, "category");
    expect(sorted.transactions.map(({ target }) => target)).toEqual([TRANSFER, TRANSFER, wants.id]);
  });

  test("bank files mark card payments", () => {
    const { log } = addRows(EMPTY_SPENDING, plan, [{ date: "2026-12-16", label: "VISA PAYMENT", amount: 600 }]);
    expect(log.transactions[0].target).toBe(TRANSFER);
  });
});

describe("what it does to figures", () => {
  test("a card payment is one move, and only the purchases on the card are spending", () => {
    const log = logOf(line("shop", 500, { account: "b", target: "food" }), out({ link: "x", category: "Money › Card payments" }), into({ link: "x", target: TRANSFER }));
    const month = summarizeMonth(plan, log, "2026-12");
    expect(month.spent).toBe(500);
    expect(month.notSpending).toEqual([]);
    expect(describePurchases(plan, log)!.purchases).toHaveLength(1);
    expect(getMoves(plan, log, month.transfers)).toEqual([
      expect.objectContaining({ amount: 500, from: "Chequing", to: "Card", kind: "Card payments" }),
    ]);
  });

  test("one side alone can say where it went, and a move counts in the month it left", () => {
    const alone = logOf(line("pay", 500, { target: transferWith("visa") }));
    expect(getMoves(plan, alone, alone.transactions)[0]).toMatchObject({ from: undefined, to: "Visa" });
    const [left, reached] = [out({ link: "x", date: "2026-11-30" }), into({ link: "x", date: "2026-12-02", target: TRANSFER })];
    expect(getMoves(plan, logOf(left, reached), [left])).toHaveLength(1);
    expect(getMoves(plan, logOf(left, reached), [reached])).toHaveLength(0);
  });

  test("a category of transfers stays out of the plan's totals and of spending", () => {
    const moves: BudgetPlan = {
      ...plan,
      incomeItems: [{ id: "pay", label: "Pay", amount: 2000, sortOrder: 0 }],
      categories: [...plan.categories, { ...needs, id: "moves", name: "Moves", kind: "transfer" }, { ...needs, id: "tfsa", name: "TFSA", parentCategoryId: "moves" }, { ...needs, id: "inside", name: "Inside", kind: "transfer", parentCategoryId: needs.id }],
      budgetItems: [...plan.budgetItems, { id: "m", label: "Broker", amount: 300, categoryId: "tfsa", sortOrder: 0 }, { id: "n", label: "Card", amount: 50, categoryId: "inside", sortOrder: 0 }],
    };
    expect(getTotalBudgeted(moves)).toBe(500);
    expect(isSavingsCategory(moves, "tfsa")).toBe(false);
    expect(getSavingsTotal(moves)).toBe(0);
    expect(getSubtreeItemTotal(moves, "moves")).toBe(300);
    expect(getSubtreeItemTotal(moves, needs.id)).toBe(500);
    const flow = layoutFlow(moves, { minSlot: 1, leafGap: 0, groupGap: 0, minHeight: 100, maxLeaves: 9 })!;
    expect(flow.groups.map(({ label, value }) => [label, value])).toEqual([[needs.name, 500], ["Left over", 1500]]);
    const log = logOf(line("x", 300, { target: "m" }));
    const month = summarizeMonth(moves, log, "2026-12");
    expect([month.spent, month.planned, month.transfers.length]).toEqual([0, 500, 1]);
    expect(describePurchases(moves, log)).toBeNull();
  });
});
