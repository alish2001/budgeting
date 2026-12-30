import type { MarketSource, Wanted } from "@/backend/prices/market";
import type { StockMarket } from "@/backend/prices/stocks";

/**
 * Coin prices in US dollars, by CoinMarketCap's own ids. The free plan goes back a year, so
 * the history here grows past what it would give us. Its terms want a credit with a link
 * wherever prices show, and what was stored deleted if we stop: those rows have this source.
 * Shapes are from their published SDK (`@coinmarketcap/sdk` 6.1.0).
 */
const NAME = "coinmarketcap";
/** One less than a year, so the first day is never just out of reach. */
const REACH_DAYS = 364;
const DAY = 86_400_000;
/** Two prices for the same coin, seen hours apart, are about this close. */
const TOLERANCE = 0.15;
const UNRANKED = 1e9;

interface Listed {
  id?: number;
  name?: string;
  slug?: string;
  cmc_rank?: number | null;
  quote?: { symbol?: string; price?: number | null }[];
}

interface History {
  quotes?: { timestamp?: string; search_interval?: string; quote?: Record<string, { price?: number }> }[];
}

const daysBefore = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) - days * DAY).toISOString().slice(0, 10);
const plain = (text = "") => text.toLowerCase().replace(/[^a-z0-9]/g, "");

interface Options {
  key: string;
  read?: typeof fetch;
  api?: string;
}

function connect({ key, read = fetch, api = "https://pro-api.coinmarketcap.com" }: Options) {
  return async (path: string, query: Record<string, string>): Promise<unknown> => {
    const response = await read(`${api}${path}?${new URLSearchParams(query)}`, {
      headers: { "X-CMC_PRO_API_KEY": key, accept: "application/json" },
    });
    if (!response.ok) throw Object.assign(new Error(`answered ${response.status}`), { status: response.status });
    return ((await response.json()) as { data?: unknown }).data;
  };
}

/** Looking up tickers, it answers 400 when it knows none of them. That's an answer, not a failure. */
const unlessUnknown = (error: unknown) => {
  if ((error as { status?: number }).status !== 400) throw error;
};

export function coinMarketCap(options: Options): MarketSource {
  const ask = connect(options);
  return {
    name: NAME,
    covers: "crypto",
    async find(asset) {
      const listed = await ask("/v3/cryptocurrency/quotes/latest", { symbol: asset.symbol, convert: "USD", skip_invalid: "true" }).catch(unlessUnknown);
      return choose(asset, Array.isArray(listed) ? listed : []);
    },
    async read(id, since, until) {
      // A day has a closing price once it's over.
      const last = daysBefore(until, 1);
      if (since && since >= last) return [];
      const reach = daysBefore(until, REACH_DAYS);
      const first = since && since > reach ? since : reach;
      const data = (await ask("/v3/cryptocurrency/quotes/historical", {
        id, interval: "24h", convert: "USD", aux: "price,search_interval",
        time_start: `${first}T23:59:59Z`, time_end: `${last}T23:59:59Z`,
      })) as Record<string, History> | undefined;
      const quotes = data?.[id]?.quotes;
      if (!quotes) throw new Error("answered without prices");
      return quotes.flatMap(({ timestamp, search_interval, quote }) => {
        const price = quote?.USD?.price;
        const on = (search_interval ?? timestamp)?.slice(0, 10);
        return on && typeof price === "number" && price > 0 ? [{ on, price }] : [];
      });
    },
  };
}

/**
 * Which of the coins with a ticker it is. A price that's far off rules one out, whatever
 * it's called. Without a price to go by, only its name will do.
 */
function choose({ symbol, name, id, price }: Wanted, listed: Listed[]): string | null {
  // Often the name we were given is only the ticker again, which says nothing.
  const names = new Set([plain(name) === plain(symbol) ? "" : plain(name), plain(id ?? "")].filter(Boolean));
  const isNamed = (coin: Listed) => names.has(plain(coin.slug)) || names.has(plain(coin.name));
  const priceOf = (coin: Listed) => coin.quote?.find((quote) => quote.symbol === "USD")?.price ?? 0;
  const [best] = listed
    .filter((coin) => coin.id !== undefined && (price ? Math.abs(priceOf(coin) / price - 1) <= TOLERANCE : isNamed(coin)))
    .sort((a, b) => Number(isNamed(b)) - Number(isNamed(a)) || (a.cmc_rank ?? UNRANKED) - (b.cmc_rank ?? UNRANKED));
  return best ? String(best.id) : null;
}

interface TokenizedStock {
  rwa_id?: number;
  name?: string;
  symbol?: string;
  asset_type?: string;
  primary_exchange?: string | null;
  tokens?: { price?: number | null }[];
}

const US_EXCHANGE = /nasdaq|nyse|new york|amex|arca|cboe|bats/i;
/** Tokens of one share stay about this close. Further apart, one of them isn't a share. */
const SPREAD = 0.03;

/**
 * US stocks and funds, by what tokens that stand for one share trade at. That is the free,
 * licensed way to a share price, and it's near rather than exact: some tokens keep their
 * dividends, and they trade while the exchange is closed. No TSX, and nothing without tokens.
 */
export function tokenizedStocks(options: Options): StockMarket {
  const ask = connect(options);
  const list = async (path: string, query: Record<string, string>) =>
    ((await ask(`/v5/real-world-assets/${path}`, { ...query, skip_invalid: "true" }).catch(unlessUnknown)) as { rwa_assets?: TokenizedStock[] } | undefined)?.rwa_assets ?? [];
  return {
    name: "coinmarketcap-stocks",
    credit: { name: "CoinMarketCap", url: "https://coinmarketcap.com" },
    async quote(ticker, known) {
      let id = known;
      if (!id) {
        // Private companies have tokens too, but those are bets, not shares.
        const listed = (await list("info", { symbol: ticker })).filter(({ rwa_id, symbol, asset_type, primary_exchange }) =>
          rwa_id !== undefined && symbol?.toUpperCase() === ticker
          && (primary_exchange ? US_EXCHANGE.test(primary_exchange) && (asset_type === "stock" || asset_type === "etf") : asset_type === "etf"));
        if (listed.length !== 1) return null;
        id = String(listed[0].rwa_id);
      }
      const asset = (await list("quotes/latest", { rwa_id: id })).find(({ rwa_id }) => String(rwa_id) === id);
      const price = agree((asset?.tokens ?? []).flatMap(({ price }) => (price ? [price] : [])));
      return asset && price ? { id, name: asset.name ?? ticker, isFund: asset.asset_type === "etf", price } : null;
    },
  };
}

/** The middle price, if most are close to it. */
function agree(prices: number[]): number | null {
  const sorted = prices.filter((price) => price > 0).sort((a, b) => a - b);
  const middle = sorted[Math.floor((sorted.length - 1) / 2)];
  if (!middle) return null;
  const near = sorted.filter((price) => Math.abs(price / middle - 1) <= SPREAD);
  return near.length * 2 > sorted.length ? Math.round(middle * 100) / 100 : null;
}
