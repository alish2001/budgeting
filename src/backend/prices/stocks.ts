import type { Database } from "@/backend/db";
import { assetKey, type AssetRef } from "@/backend/imports/batch";
import { findAssets } from "@/backend/imports/write";
import type { StockLookup, StockPrice } from "@/lib/stock-price";

export interface StockQuote {
  /** The market's own id for it, which a ticker can never be. */
  id: string;
  name: string;
  isFund: boolean;
  /** In US dollars. */
  price: number;
}

export interface StockMarket {
  /** Matches `price_rules.provider`. */
  name: string;
  credit: StockPrice["credit"];
  /** By the id from before when there is one. Null when it has no price it can stand behind. */
  quote(ticker: string, id: string | null): Promise<StockQuote | null>;
}

const FRESH_FOR = "6 hours";
/** Tickers are unique within the US, and may be another company anywhere else. */
const MARKET = "US";

/**
 * Kept in this server's memory only: enough to stop one person, or one typo asked for
 * over and over, from using up a month's calls.
 */
const HOUR = 3_600_000;
const MOST_AN_HOUR = 30;
const recent = new Map<string, number[]>();
const missing = new Map<string, number>();

function mayAsk(userId: string, now = Date.now()): boolean {
  if (recent.size > 5000) recent.clear();
  const times = (recent.get(userId) ?? []).filter((time) => now - time < HOUR);
  if (times.length < MOST_AN_HOUR) times.push(now);
  else return false;
  recent.set(userId, times);
  return true;
}

/** The first person to ask for a ticker has it fetched and stored; for the next few hours everyone else gets that. */
export async function lookUpStock(database: Database, market: StockMarket, ticker: string, today: string, userId: string): Promise<StockLookup> {
  const [known] = await database.asSystem((db) =>
    db.query<{ name: string; id: string; price: number; on: string; is_fresh: boolean }>(`
      select a.name, r.provider_symbol as id, p.price::float8 as price, p.on_date as "on",
             coalesce(r.checked_at > now() - interval '${FRESH_FOR}', false) as is_fresh
      from asset_codes c join assets a on a.id = c.asset_id
      join price_rules r on r.asset_id = a.id and r.provider = $2
      join lateral (select price, on_date from prices where asset_id = a.id order by on_date desc limit 1) p on true
      where c.scheme = '${MARKET}' and c.code = $1`, [ticker, market.name]));
  const [rate] = await database.asSystem((db) => db.query<{ in_cad: number }>(
    `select (1 / p.price)::float8 as in_cad from prices p join assets a on a.id = p.asset_id
     where a.kind = 'currency' and a.symbol = 'CAD' and p.price > 0 and not p.is_estimate order by p.on_date desc limit 1`));
  const answer = (name: string, price: number, on: string): StockLookup =>
    ({ found: [{ symbol: ticker, name, price, currency: "USD", inCad: rate?.in_cad ?? null, on, credit: market.credit }] });
  // An older one says how old it is, which beats nothing.
  const fallBack = (): StockLookup => (known ? answer(known.name, known.price, known.on) : { problem: "failed" });
  if (known?.is_fresh) return fallBack();
  if ((missing.get(ticker) ?? 0) > Date.now()) return { found: [] };
  if (!mayAsk(userId)) return fallBack();

  let quote: StockQuote | null;
  try {
    quote = await market.quote(ticker, known?.id ?? null);
  } catch (error) {
    console.warn(`Prices from ${market.name}:`, error instanceof Error ? error.message : "unknown");
    return fallBack();
  }
  if (!quote) {
    if (known) return fallBack();
    if (missing.size > 5000) missing.clear();
    missing.set(ticker, Date.now() + 6 * HOUR);
    return { found: [] };
  }
  const { id, name, isFund, price } = quote;
  const asset: AssetRef = { kind: isFund ? "fund" : "stock", symbol: ticker, market: MARKET, name, quote: "USD" };
  const assetId = (await findAssets(database, [asset])).get(assetKey(asset));
  await database.asSystem(async (db) => {
    await db.query(
      `insert into price_rules (asset_id, method, provider, provider_symbol, checked_at) values ($1, 'market', $2, $3, now())
       on conflict (asset_id) do update set provider = excluded.provider, provider_symbol = excluded.provider_symbol, checked_at = now()`,
      [assetId, market.name, id]);
    // An estimate, so a price from a stock exchange always wins.
    await db.query(
      `insert into prices (asset_id, on_date, price, source, is_estimate) values ($1, $2, $3, $4, true)
       on conflict (asset_id, on_date) do update set price = excluded.price, source = excluded.source where prices.is_estimate`,
      [assetId, today, price, market.name]);
  });
  return answer(name, price, today);
}

/** Asks again about the US shares somebody holds, when the last price is a few hours old. Says how many. */
export async function refreshHeldStocks(database: Database, market: StockMarket, today: string, userId: string): Promise<number> {
  const held = await database.asUser(userId, (db) =>
    db.query<{ asset_id: string }>("select asset_id from transactions where kind = 'trade' group by asset_id having abs(sum(units)) > 1e-9"));
  if (held.length === 0) return 0;
  const due = await database.asSystem((db) => db.query<{ asset_id: string; ticker: string }>(`
    select c.asset_id, c.code as ticker from asset_codes c left join price_rules r on r.asset_id = c.asset_id
    where c.scheme = '${MARKET}' and c.asset_id in (select value::uuid from jsonb_array_elements_text($1::jsonb))
      -- One it had never heard of is worth another try now and then.
      and (r.asset_id is null or r.checked_at < now() - case when r.provider_symbol is null then interval '7 days' else interval '${FRESH_FOR}' end)
    limit 20`, [JSON.stringify(held.map(({ asset_id }) => asset_id))]));
  await Promise.all(due.map(async ({ asset_id, ticker }) => {
    const answer = await lookUpStock(database, market, ticker, today, userId);
    if (!("found" in answer) || answer.found.length > 0) return;
    await database.asSystem((db) => db.query(
      `insert into price_rules (asset_id, method, provider, checked_at) values ($1, 'market', $2, now())
       on conflict (asset_id) do update set checked_at = now()`, [asset_id, market.name]));
  }));
  return due.length;
}
