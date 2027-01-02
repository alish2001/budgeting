import { describe, expect, test } from "bun:test";
import type { Past, PastListing } from "@/backend/past";
import { hideNumbers } from "@/lib/assistant/hide-numbers";
import { describeListing, findInterest, readEntry } from "@/lib/assistant/past";
import { regularPayment } from "@/lib/loan-history";

const TODAY = "2026-12-31";
const listing = (rest: Partial<PastListing>): PastListing => ({
  accountId: "a", assetId: "b", name: "Van loan", accountKind: "loan", assetKind: "currency", symbol: "CAD", asset: "Canadian dollar", quote: "CAD",
  openedOn: null, closedOn: null, value: -9_000, units: -9_000, isFed: true, hasPast: false, owedOnIt: null, appId: "a", loanAppId: null, ...rest,
});
const fresh = { listing: null, before: null, others: [], today: TODAY };
const van = { what: "car" as const, name: "Van", on: "2022-01-10", price: 60_000 };

describe("what the assistant reads from a statement", () => {
  test("a car on a loan, paid off early with lump sums", () => {
    const { past, lines, facts } = readEntry({
      ...van, loan: { down: 12_000, interest: 6.99, months: 48, events: [{ what: "lump sum", on: "2022-09-01", amount: 10_000 }, { what: "paid off", on: "2023-07-02" }] },
    }, fresh);
    expect(past).toMatchObject({ type: "thing", kind: "vehicle", loan: { principal: 48_000, payment: null, events: [{ kind: "extra" }, { kind: "payoff" }] } });
    expect(lines[0]).toContain("paid off Jul 2, 2023");
    expect(facts).toMatchObject({ loan: { paidOff: "2023-07-02" } });
  });

  test("interest comes from the payment and the term, and is never made up", () => {
    for (const annualRate of [0, 4.5, 12.99]) {
      const terms = { principal: 30_000, months: 60, perYear: 26, compoundsPerYear: 12 };
      expect(findInterest({ ...terms, payment: regularPayment({ ...terms, annualRate }) })).toBeCloseTo(annualRate, 1);
    }
    expect(findInterest({ principal: 30_000, payment: 100, months: 60, perYear: 12, compoundsPerYear: 12 })).toBeNull();
    expect(() => readEntry({ ...van, loan: { months: 48 } }, fresh)).toThrow("its interest");
    expect(() => readEntry({ what: "loan", name: "Loan", on: "2022-01-10", loan: { borrowed: 5_000, interest: 5 } }, fresh)).toThrow("how long");
  });

  test("adding to a loan keeps what was there, and a corrected balance replaces the old one", () => {
    const before: Past = { type: "loan", accountId: "a", name: "Van loan", startedOn: "2022-01-10", loan: {
      isLine: false, principal: 48_000, down: null, annualRate: 5, months: 60, payment: null, perYear: 12,
      events: [{ kind: "extra", on: "2022-05-01", amount: 1_000 }, { kind: "owed", on: "2023-01-31", amount: 30_000 }],
    } };
    const { past } = readEntry({ ref: "p1", loan: { events: [
      { what: "lump sum", on: "2022-05-01", amount: 1_000 }, { what: "lump sum", on: "2022-06-01", amount: 2_000 }, { what: "balance", on: "2023-01-31", amount: 31_000 },
    ] } }, { ...fresh, listing: listing({}), before });
    expect(past).toMatchObject({ accountId: "a", loan: { principal: 48_000, annualRate: 5, events: [
      { kind: "extra", amount: 1_000 }, { kind: "extra", amount: 2_000 }, { kind: "owed", amount: 31_000 },
    ] } });
  });

  test("trades that are there already aren't added twice", () => {
    const before: Past = { type: "shares", accountId: "a", assetId: "b", kind: "stock", symbol: "XYZ", name: "XYZ Inc", account: "TFSA", currency: "USD", priceNow: null,
      trades: [{ on: "2024-02-01", units: 10, price: 50 }] };
    const around = { ...fresh, before, listing: listing({ accountKind: "brokerage", assetKind: "stock", symbol: "XYZ", isFed: false }) };
    const trades = [{ do: "buy" as const, on: "2024-02-01", units: 10, price: 50 }, { do: "sell" as const, on: "2025-02-01", units: 4, price: 80 }];
    expect(readEntry({ ref: "p1", trades }, around)).toMatchObject({ facts: { tradesAdded: 1, heldAfter: 6, alreadyThere: 1 }, past: { accountId: "a", trades: [{ units: 10 }, { units: -4 }] } });
    // In another currency they go by themselves, for the server to convert
    const apart = readEntry({ ref: "p1", currency: "CAD", trades }, around).past;
    expect(apart).toMatchObject({ currency: "CAD", account: "TFSA", trades: [{ units: -4 }] });
    expect("accountId" in apart && apart.accountId).toBeUndefined();
  });

  test("says what something new could be a second one of, and refuses what only has an amount", () => {
    const others = [listing({}), listing({ name: "Brokerage", accountKind: "brokerage", value: 5_000 })];
    expect(readEntry({ ...van, loan: { interest: 5, months: 48 } }, { ...fresh, others }).lines[1]).toContain("Van loan");
    expect(readEntry({ what: "stock", ticker: "xyz", currency: "USD", trades: [{ do: "buy", on: "2024-02-01", units: 1, price: 5 }] }, { ...fresh, others }).lines[1]).toContain("Brokerage");
    const whole = others[1];
    expect(describeListing(whole)).toContain("only an amount");
    expect(() => readEntry({ ref: "p1", price: 1 }, { ...fresh, listing: whole })).toThrow("count it twice");
  });

  test("a car that only had an amount, with the loan that's listed by itself and the line that pays it", () => {
    const fed = listing({ name: "Civic", accountKind: "vehicle", value: 20_000 });
    const before: Past = { type: "thing", accountId: "a", kind: "vehicle", name: "Civic", boughtOn: "", price: 0, worthNow: null, sold: null, loan: null };
    const owed = { isLine: false, principal: 0, down: null, annualRate: 5, months: null, payment: null, perYear: 12 as const, events: [{ kind: "owed" as const, on: "2026-06-30", amount: 9_000 }] };
    const around = { ...fresh, listing: fed, before, plan: { itemId: "line" },
      itsLoan: { listing: listing({ accountId: "l" }), before: { type: "loan" as const, accountId: "l", name: "Van loan", startedOn: "", loan: owed } } };
    expect(readEntry({ ref: "p1", loanRef: "p2", on: "2024-01-10", price: 34_000, loan: { down: 10_000, months: 48 } }, around).past).toMatchObject({
      accountId: "a", boughtOn: "2024-01-10", loanAccountId: "l", plan: { itemId: "line" }, loan: { principal: 24_000, annualRate: 5, events: [{ kind: "owed", amount: 9_000 }] },
    });
    expect(() => readEntry({ ref: "p1", on: "2024-01-10" }, { ...fresh, listing: fed, before })).toThrow("what it cost");
  });
});

describe("numbers that identify someone", () => {
  test("are taken out", () => {
    expect(hideNumbers("SIN 046 454 286, also 046454286 and 123-45-6789")).toBe("SIN [hidden], also [hidden] and [hidden]");
    expect(hideNumbers("Visa 4111 1111 1111 1111, Amex 3782-822463-10005")).toBe("Visa …1111, Amex …0005");
    expect(hideNumbers("Account 002938475610.")).toBe("Account …5610.");
  });

  test("short ones too, after a word that gives them away", () => {
    for (const [text, hidden] of [
      ["Account number: 1234567", "Account number: …567"], ["Acct # 12-34567, balance 5,200.00", "Acct # …567, balance 5,200.00"],
      ["Chequing account 1234567 has 5200 in it", "Chequing account …567 has 5200 in it"], ["Account no.\n7654321", "Account no.\n…321"],
      ["Transit 01234, institution 003", "Transit [hidden], institution [hidden]"], ["01234-003-1234567", "…567"], ["Loan number 88123456", "Loan number …456"],
      ["Account Type,Account Number,Date,Amount\nChequing,01234-1234567,11/2/2026,-1200\n\"Savings, old\",7654321,11/3/2026,45000", "Account Type,Account Number,Date,Amount\nChequing,…567,11/2/2026,-1200\n\"Savings, old\",…321,11/3/2026,45000"],
      ["Account | Balance\n1234567 | 5200", "Account | Balance\n…567 | 5200"],
    ]) expect(hideNumbers(text)).toBe(hidden);
  });

  test("and nothing else is", () => {
    for (const text of [
      "2024-01-15 100 45.20", "$123 456 789", "0.123456789 BTC", "1000 2000 3000 4000", "20240115", "$1234567890", "48,000.00 over 48 months", "2022-01-10..2023-07-02", "1234567890.55",
      "Savings account 12000", "TFSA account: 34000", "account 120000", "Account balance 5200000", "Account 1,234,567", "Account 1234567.89", "account $1234567",
      "transit 156 a month", "Transit 15000.50", "Account 20261102", "Account opened 2026-11-02", "Loan 25000 over 48 months", "Account number 1234567.50", "Account,Balance\nChequing,5200",
    ]) expect(hideNumbers(text)).toBe(text);
  });
});
