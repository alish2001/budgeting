import type { MarketSource, Wanted } from "@/backend/prices/market";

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

export function coinMarketCap({ key, read = fetch, api = "https://pro-api.coinmarketcap.com" }: Options): MarketSource {
  async function ask(path: string, query: Record<string, string>): Promise<unknown> {
    const response = await read(`${api}${path}?${new URLSearchParams(query)}`, {
      headers: { "X-CMC_PRO_API_KEY": key, accept: "application/json" },
    });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    return ((await response.json()) as { data?: unknown }).data;
  }

  return {
    name: NAME,
    covers: "crypto",
    async find(asset) {
      const listed = await ask("/v3/cryptocurrency/quotes/latest", { symbol: asset.symbol, convert: "USD", skip_invalid: "true" });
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
