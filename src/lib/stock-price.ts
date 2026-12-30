import { callApi } from "@/lib/api";
import { HAS_BACKEND } from "@/lib/has-backend";

export interface StockPrice {
  symbol: string;
  name: string;
  /** About what a share costs: close enough to plan with, not to trade on. */
  price: number;
  /** Never converted. */
  currency: string;
  /** Canadian dollars for one of `currency`, by the central bank's last rate. Null when there's none yet. */
  inCad: number | null;
  /** The day it's from, YYYY-MM-DD. */
  on: string;
  /** Has to be shown, as a link, next to a price that was filled in. */
  credit: { name: string; url: string };
}

/** "off" when there's nobody signed in or nowhere to ask: leave the lookup out and let people type a price. */
export type StockLookup = { found: StockPrice[] } | { problem: "off" | "failed" };

/** "nvda" or "$NVDA" to "NVDA". Null when it can't be a ticker. */
export function cleanTicker(text: string): string | null {
  const ticker = text.trim().replace(/^\$/, "").toUpperCase();
  return /^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker) ? ticker : null;
}

/** An empty list means there's no price for it, which is so for TSX and private companies. */
export async function findStockPrice(ticker: string): Promise<StockLookup> {
  if (!HAS_BACKEND) return { problem: "off" };
  const symbol = cleanTicker(ticker);
  if (!symbol) return { found: [] };
  try {
    const response = await callApi(`/api/stock-price?${new URLSearchParams({ ticker: symbol })}`);
    if (response.status === 401 || response.status === 404) return { problem: "off" };
    return response.ok ? ((await response.json()) as StockLookup) : { problem: "failed" };
  } catch {
    return { problem: "failed" };
  }
}
