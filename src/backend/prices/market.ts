import { insertRows, type Database } from "@/backend/db";
import type { AssetKind } from "@/backend/imports/batch";

export interface MarketPrice {
  on: string;
  price: number;
}

/** Something to find at a market, as far as we know it. */
export interface Wanted {
  symbol: string;
  name: string;
  /** CoinGecko's id for a coin, as Lunch Money gives it. */
  id: string | null;
  /** About what it's worth in its own quote currency, to tell apart two with one ticker. */
  price: number | null;
}

/** Somewhere prices are published. Adding one means writing this and listing it in `sources.ts`. */
export interface MarketSource {
  /** Matches `price_rules.provider`. */
  name: string;
  /**
   * What it traded at on each day, in the asset's `quote`, not adjusted for splits that came
   * later (see `asset_splits`). `since` is the last day we have, or null for as far back as it goes.
   */
  read(symbol: string, since: string | null, until: string): Promise<MarketPrice[]>;
  /** The kind of asset it finds by itself. Anything else needs a row in `price_rules`. */
  covers?: AssetKind;
  /** What this market calls it. Null when it can't be sure: no price beats another coin's. */
  find?(asset: Wanted): Promise<string | null>;
}

/**
 * Official daily rates, no key needed: https://www.bankofcanada.ca/valet-api-how-to/
 * They are Canadian dollars per US dollar; the database keeps the reverse.
 */
export function bankOfCanada(read: typeof fetch = fetch): MarketSource {
  return {
    name: "bank-of-canada",
    async read(series, since, until) {
      const url = `https://www.bankofcanada.ca/valet/observations/${series}/json?start_date=${since ?? "2017-01-03"}&end_date=${until}`;
      const response = await read(url);
      if (!response.ok) throw new Error(`Bank of Canada: ${response.status}`);
      const body = (await response.json()) as { observations: Record<string, unknown>[] };
      return body.observations.flatMap((row) => {
        const rate = Number((row[series] as { v?: string } | undefined)?.v);
        return rate > 0 && typeof row.d === "string" ? [{ on: row.d, price: 1 / rate }] : [];
      });
    },
  };
}

/** How long a price is good for before it's worth asking again. */
const FRESH_FOR = "6 hours";
/** A coin nobody could name is looked for again after this. */
const LOOK_AGAIN_AFTER = "7 days";
const RETRY_AFTER = "1 hour";
/** For one request, so somebody with hundreds of coins can't use up everyone's allowance. */
const MOST_TO_FIND = 20;
const MOST_TO_READ = 40;

interface Refresh {
  added: number;
  failed: string[];
}

/**
 * Fetches what is missing for assets that follow a market. What one person holds is
 * fetched the first time they look, and is there for everyone after that. Without
 * `heldBy` it is for everything anybody holds.
 */
export async function refreshMarketPrices(
  database: Database,
  sources: MarketSource[],
  today: string,
  heldBy?: string,
): Promise<Refresh> {
  const held = heldBy === undefined ? null : await database.asUser(heldBy, (db) =>
    db.query<{ asset_id: string }>("select asset_id from balances union select asset_id from transactions"));
  const ids = held && JSON.stringify(held.map(({ asset_id }) => asset_id));
  for (const source of sources) await followMarket(database, source, today, ids);

  // Marked before asking, so two requests at once don't both ask.
  const due = await database.asSystem((db) =>
    db.query<{ asset_id: string; provider: string; symbol: string; last: string | null }>(`
      with due as (
        select r.asset_id from price_rules r join assets a on a.id = r.asset_id
        where r.method = 'market' and r.provider_symbol is not null and a.owner_id is null
          and r.provider in (select jsonb_array_elements_text($2::jsonb))
          and (r.checked_at is null or r.checked_at < now() - interval '${FRESH_FOR}')
          and ($1::jsonb is null or a.kind = 'currency' or a.id in (select value::uuid from jsonb_array_elements_text($1::jsonb)))
        order by r.checked_at nulls first limit ${MOST_TO_READ}
        for update of r skip locked
      )
      update price_rules r set checked_at = now() from due where r.asset_id = due.asset_id
      returning r.asset_id, r.provider, r.provider_symbol as symbol,
        (select max(p.on_date) from prices p where p.asset_id = r.asset_id and not p.is_estimate) as last`,
    [ids, JSON.stringify(sources.map(({ name }) => name))]));
  let added = 0;
  const failed: string[] = [];
  await Promise.all(due.map(async ({ asset_id, provider, symbol, last }) => {
    try {
      const found = await sources.find(({ name }) => name === provider)!.read(symbol, last, today);
      await database.asSystem((db) => insertRows(db, "prices",
        { asset_id: "uuid", on_date: "date", price: "numeric", source: "text" },
        found.map(({ on, price }) => ({ asset_id, on_date: on, price, source: provider })),
        "on conflict (asset_id, on_date) do update set price = excluded.price, source = excluded.source, is_estimate = false"));
      added += found.length;
    } catch (error) {
      // One market being down shouldn't stop the rest; the last price still stands.
      failed.push(symbol);
      report(provider, error);
      await database.asSystem((db) => db.query(
        `update price_rules set checked_at = now() - interval '${FRESH_FOR}' + interval '${RETRY_AFTER}' where asset_id = $1`, [asset_id]));
    }
  }));
  return { added, failed };
}

/** Finds what a market calls each asset it covers that nobody has a real price for yet. */
async function followMarket(database: Database, source: MarketSource, today: string, ids: string | null) {
  const { name, covers, find } = source;
  if (!covers || !find) return;
  const unknown = await database.asSystem((db) =>
    db.query<{ asset_id: string; symbol: string; name: string; id: string | null; price: number | null }>(`
      with claimed as (
        insert into price_rules (asset_id, method, provider, checked_at)
        select a.id, 'market', $1, now() from assets a left join price_rules r on r.asset_id = a.id
        where a.owner_id is null and a.kind = $2
          and ($3::jsonb is null or a.id in (select value::uuid from jsonb_array_elements_text($3::jsonb)))
          and (r.asset_id is null or (r.provider = $1 and r.provider_symbol is null and r.checked_at < now() - interval '${LOOK_AGAIN_AFTER}'))
          and not exists (select 1 from prices p where p.asset_id = a.id and not p.is_estimate)
        limit ${MOST_TO_FIND}
        on conflict (asset_id) do update set checked_at = now()
          where price_rules.provider_symbol is null and price_rules.checked_at < now() - interval '${LOOK_AGAIN_AFTER}'
        returning asset_id
      )
      select a.id as asset_id, a.symbol, a.name,
             (select code from asset_codes c where c.asset_id = a.id and c.scheme = 'coingecko' limit 1) as id,
             (select p.price::float8 from prices p where p.asset_id = a.id and p.on_date between $4::date - 1 and $4::date
               order by p.on_date desc limit 1) as price
      from claimed join assets a on a.id = claimed.asset_id`, [name, covers, ids, today]));
  await Promise.all(unknown.map(async ({ asset_id, ...asset }) => {
    try {
      const symbol = await find(asset);
      if (symbol) {
        await database.asSystem((db) => db.query(
          "update price_rules set provider_symbol = $2, checked_at = null where asset_id = $1", [asset_id, symbol]));
      }
    } catch (error) {
      report(name, error);
      await database.asSystem((db) => db.query(
        `update price_rules set checked_at = now() - interval '${LOOK_AGAIN_AFTER}' + interval '${RETRY_AFTER}' where asset_id = $1`, [asset_id]));
    }
  }));
}

const report = (source: string, error: unknown) =>
  console.warn(`Prices from ${source}:`, error instanceof Error ? error.message : "unknown");
