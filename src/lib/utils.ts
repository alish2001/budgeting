import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const currencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

const wholeCurrencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const compactCurrencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});

export function formatCurrency(amount: number): string {
  return currencyFormatter.format(amount);
}

/** Drops ".00" so whole amounts stay easy to scan. */
export function formatMoney(amount: number): string {
  const cents = Math.round(amount * 100);
  return cents % 100 === 0
    ? wholeCurrencyFormatter.format(cents / 100)
    : currencyFormatter.format(cents / 100);
}

export function formatWholeMoney(amount: number): string {
  return wholeCurrencyFormatter.format(Math.round(amount));
}

export function formatCompactMoney(amount: number): string {
  return compactCurrencyFormatter.format(amount);
}

/** For the marks of a scale: as short as tells marks `step` apart from each other. */
export function formatMoneyMark(amount: number, step: number): string {
  const unit = [1e9, 1e6, 1e3].find((size) => Math.abs(amount) >= size) ?? 1;
  let digits = 0;
  while (digits < 6 && Math.abs(((step / unit) * 10 ** digits) % 1) > 1e-6) digits += 1;
  return getMarkFormatter(digits).format(amount);
}

const markFormatters = new Map<number, Intl.NumberFormat>();
function getMarkFormatter(digits: number): Intl.NumberFormat {
  let formatter = markFormatters.get(digits);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      notation: "compact",
      minimumFractionDigits: 0,
      maximumFractionDigits: digits,
    });
    markFormatters.set(digits, formatter);
  }
  return formatter;
}

const shortMonthFormatter = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric" });

/** "Mar 2030", counted in months from now. */
export function formatShortMonth(monthsFromNow: number): string {
  const now = new Date();
  return shortMonthFormatter.format(new Date(now.getFullYear(), now.getMonth() + monthsFromNow, 1));
}

/** "March 2030", counted in months from now. */
export function formatMonth(monthsFromNow: number): string {
  const now = new Date();
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(
    new Date(now.getFullYear(), now.getMonth() + monthsFromNow, 1),
  );
}

export function formatPercent(value: number): string {
  if (value > 0 && value < 1) return "<1%";
  return `${Math.round(value)}%`;
}
