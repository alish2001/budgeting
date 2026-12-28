import { describe, expect, test } from "bun:test";
import { loanBalances, loanPayment, loanPayoff } from "@/lib/loan";
import { projectNetWorth } from "@/lib/projection";

describe("loans", () => {
  test("payment matches the textbook 30-year 6% mortgage", () => {
    expect(loanPayment(100_000, 6, 360)).toBeCloseTo(599.55, 2);
  });
  test("that payment clears the loan in that time", () => {
    const payment = loanPayment(20_000, 7, 60);
    const payoff = loanPayoff({ balance: 20_000, annualRate: 7, payment });
    expect(payoff?.months).toBe(60);
    expect(payoff?.interest).toBeCloseTo(payment * 60 - 20_000, 1);
    expect(loanBalances({ balance: 20_000, annualRate: 7, payment }, 72)[60]).toBe(0);
  });
  test("handles no interest, nothing owed and payments that never catch up", () => {
    expect(loanPayment(1200, 0, 12)).toBe(100);
    expect(loanPayoff({ balance: 1200, annualRate: 0, payment: 100 })).toEqual({ months: 12, interest: 0 });
    expect(loanPayoff({ balance: 0, annualRate: 5, payment: 0 })?.months).toBe(0);
    expect(loanPayoff({ balance: 10_000, annualRate: 12, payment: 100 })).toBeNull();
    expect(loanBalances({ balance: 10_000, annualRate: 12, payment: 50 }, 1)[1]).toBe(10_050);
  });
  test("projection takes month-by-month extras and what is owed", () => {
    const values = projectNetWorth({
      start: 0, monthly: 100, annualReturn: 0, months: 3,
      extraIn: (month) => (month >= 2 ? 50 : 0),
      owedAt: (month) => 300 - month * 100,
    });
    expect(values).toEqual([-300, -100, 150, 400]);
  });
});
