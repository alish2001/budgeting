import { coinMarketCap } from "@/backend/prices/coin-market-cap";
import { bankOfCanada, type MarketSource } from "@/backend/prices/market";

/** Prices are only worth a short wait: the last ones still stand. */
const impatient = ((url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(4000) })) as typeof fetch;

/**
 * Every market prices come from. Stocks go here too, once there's a source for them:
 * a `MarketSource` that covers "stock", and nothing else has to change.
 */
export function marketSources(): MarketSource[] {
  const { COINMARKETCAP_API_KEY, COINMARKETCAP_API } = process.env;
  return [
    bankOfCanada(impatient),
    ...(COINMARKETCAP_API_KEY ? [coinMarketCap({ key: COINMARKETCAP_API_KEY, read: impatient, api: COINMARKETCAP_API })] : []),
  ];
}
