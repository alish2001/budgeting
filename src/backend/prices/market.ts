import { insertRows, type Database } from "@/backend/db";

export interface MarketPrice {
  on: string;
  price: number;
}

/** Somewhere prices are published. Adding one means writing this and nothing else. */
export interface MarketSource {
  /** Matches `price_rules.provider`. */
  name: string;
  /** What it traded at on each day, not adjusted for splits that came later (see `asset_splits`). */
  read(symbol: string, since: string, until: string): Promise<MarketPrice[]>;
}

/**
 * Official daily rates, no key needed: https://www.bankofcanada.ca/valet-api-how-to/
 * They are Canadian dollars per US dollar; the database keeps the reverse.
 */
export function bankOfCanada(read: typeof fetch = fetch): MarketSource {
  return {
    name: "bank-of-canada",
    async read(series, since, until) {
      const url = `https://www.bankofcanada.ca/valet/observations/${series}/json?start_date=${since}&end_date=${until}`;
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

/**
 * Fetches what is missing for every asset that follows a market. Shared by
 * everyone, so it runs once a day as the system, whoever holds them.
 */
export async function refreshMarketPrices(
  database: Database,
  sources: MarketSource[],
  today: string,
  since = "2017-01-03",
): Promise<{ added: number; failed: string[] }> {
  const due = await database.asSystem((db) =>
    db.query<{ asset_id: string; provider: string; symbol: string; last: string | null }>(`
      select r.asset_id, r.provider, r.provider_symbol as symbol, max(p.on_date) as last
      from price_rules r join assets a on a.id = r.asset_id left join prices p on p.asset_id = r.asset_id
      where r.method = 'market' and a.owner_id is null
      group by r.asset_id`),
  );
  let added = 0;
  const failed: string[] = [];
  for (const { asset_id, provider, symbol, last } of due) {
    const source = sources.find(({ name }) => name === provider);
    if (!source || (last && last >= today)) continue;
    try {
      const found = await source.read(symbol, last ?? since, today);
      await database.asSystem(async (db) => {
        await insertRows(db, "prices", { asset_id: "uuid", on_date: "date", price: "numeric", source: "text" },
          found.map(({ on, price }) => ({ asset_id, on_date: on, price, source: provider })),
          "on conflict (asset_id, on_date) do update set price = excluded.price, source = excluded.source, is_estimate = false");
        await db.query("update price_rules set checked_at = now() where asset_id = $1", [asset_id]);
      });
      added += found.length;
    } catch {
      // One market being down shouldn't stop the rest; the last price still stands.
      failed.push(symbol);
    }
  }
  return { added, failed };
}
