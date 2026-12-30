import { coinMarketCap, tokenizedStocks } from "@/backend/prices/coin-market-cap";
import { bankOfCanada, type MarketSource } from "@/backend/prices/market";
import type { StockMarket } from "@/backend/prices/stocks";

/** Prices are only worth a short wait: the last ones still stand. */
const impatient = ((url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(4000) })) as typeof fetch;

export const exchangeRates = bankOfCanada(impatient);

/**
 * Every market with a past to fetch. Stock history goes here too, once there's a source
 * for it: a `MarketSource` that covers "stock", and nothing else has to change.
 */
export function marketSources(): MarketSource[] {
  const options = coinMarketCapOptions();
  return [exchangeRates, ...(options ? [coinMarketCap(options)] : [])];
}

/** Where a typed ticker's price today comes from, if anywhere. */
export function stockMarket(): StockMarket | null {
  const options = coinMarketCapOptions();
  return options && tokenizedStocks(options);
}

function coinMarketCapOptions() {
  const { COINMARKETCAP_API_KEY: key, COINMARKETCAP_API: api } = process.env;
  return key ? { key, api, read: impatient } : null;
}
