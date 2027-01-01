import { beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Database } from "@/backend/db";
import { createInPage } from "@/backend/in-page";
import { currency, type AssetRef, type ImportBatch } from "@/backend/imports/batch";
import { readLunchMoneyData, type LunchMoneyData } from "@/backend/imports/lunch-money";
import { findAssets, writeBatch } from "@/backend/imports/write";
import { migrate } from "@/backend/migrations";
import { addPerson } from "@/backend/people";
import { coinMarketCap } from "@/backend/prices/coin-market-cap";
import { refreshMarketPrices } from "@/backend/prices/market";
import { getHoldings, getPriceGaps, getWorthHistory } from "@/backend/queries";

const TODAY = new Date().toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.parse(TODAY) - days * 86_400_000).toISOString().slice(0, 10);

interface Coin { id: number; name: string; slug: string; symbol: string; cmc_rank: number | null; price: number }
let coins: Coin[] = [];
let asked: URL[] = [];
let status = 200;

/** CoinMarketCap, as far as its published SDK describes it. A coin is worth a dollar less each day back. */
const market = coinMarketCap({
  key: "made-up",
  read: (async (address: string, init: RequestInit) => {
    const url = new URL(address);
    asked.push(url);
    expect(new Headers(init.headers).get("X-CMC_PRO_API_KEY")).toBe("made-up");
    expect(address).not.toContain("made-up");
    if (status !== 200) return Response.json({ status: { error_code: status } }, { status });
    const query = url.searchParams;
    if (url.pathname === "/v3/cryptocurrency/quotes/latest") {
      const found = coins.filter(({ symbol }) => symbol === query.get("symbol"));
      // The real one does this when it knows none of them.
      if (!found.length) return Response.json({}, { status: 400 });
      return Response.json({ data: found.map(({ price, ...coin }) => ({ ...coin, quote: [{ id: 2781, symbol: "USD", price }] })) });
    }
    const coin = coins.find(({ id }) => String(id) === query.get("id"))!;
    const [from, to] = ["time_start", "time_end"].map((name) => Date.parse(query.get(name)!));
    const quotes = [];
    for (let time = from; time <= to; time += 86_400_000) {
      const ago = Math.round((Date.parse(TODAY) - Date.parse(new Date(time).toISOString().slice(0, 10))) / 86_400_000);
      quotes.push({ timestamp: new Date(time + 60_000).toISOString(), search_interval: new Date(time).toISOString(), quote: { USD: { price: coin.price - ago } } });
    }
    return Response.json({ data: { [coin.id]: { id: coin.id, quotes } } });
  }) as unknown as typeof fetch,
});

let database: Database;
let people = 0;
beforeAll(async () => {
  database = await createInPage();
  await migrate(database);
  await findAssets(database, [currency("CAD"), currency("USD")]);
}, 30_000);
beforeEach(() => {
  coins = [];
  asked = [];
  status = 200;
});

async function holder(asset: AssetRef, on = TODAY): Promise<string> {
  people += 1;
  const id = `00000000-0000-4000-a000-${String(people).padStart(12, "0")}`;
  await addPerson(database, id);
  await writeBatch(database, id, {
    source: "test", accounts: [{ id: "w", name: "Wallet", kind: "wallet" }], balances: [{ account: "w", asset, on, units: 2 }], transactions: [],
  } satisfies ImportBatch);
  return id;
}
const coin = (symbol: string, coinId?: string, name?: string): AssetRef => ({ kind: "crypto", symbol, coinId, name, quote: "USD" });
const refresh = (heldBy?: string) => refreshMarketPrices(database, [market], TODAY, heldBy);
const system = <Row>(sql: string, values: unknown[] = []) => database.asSystem((db) => db.query<Row>(sql, values));
const quoteFor = async (asset: AssetRef, price: number) => {
  const [id] = (await findAssets(database, [asset])).values();
  await system("insert into prices (asset_id, on_date, price, source, is_estimate) values ($1, $2, $3, 'lunch-money', true) on conflict do nothing", [id, TODAY, price]);
};
const symbolOf = async (id: string) =>
  (await system<{ provider_symbol: string | null }>("select provider_symbol from price_rules r join asset_codes c using (asset_id) where c.code = $1", [id]))[0]?.provider_symbol;
const age = (interval: string) => system(`update price_rules set checked_at = checked_at - interval '${interval}'`);

describe("coin prices", () => {
  test("a year is fetched the first time anyone holds a coin, and the next person gets it from here", async () => {
    coins = [{ id: 1, name: "Bitcoin", slug: "bitcoin", symbol: "BTC", cmc_rank: 1, price: 1000 }];
    const first = await holder(coin("BTC", "bitcoin"), daysAgo(500));
    expect(await refresh(first)).toEqual({ added: 364, failed: [] });
    expect(asked).toHaveLength(2);
    expect(Object.fromEntries(asked[1].searchParams)).toMatchObject({ id: "1", interval: "24h", time_start: `${daysAgo(364)}T23:59:59Z`, time_end: `${daysAgo(1)}T23:59:59Z` });
    const rows = await database.asUser(first, (db) => getHoldings(db, daysAgo(100)));
    expect(rows).toMatchObject([{ units: 2, price: 900, market: "coinmarketcap", isEstimate: false }]);
    const history = await database.asUser(first, (db) => getWorthHistory(db, daysAgo(300), TODAY, 100));
    expect(history.map(({ groups }) => groups.crypto! > 0)).toEqual([true, true, true, true]);
    // Held for longer than there are prices: left out, and said so, instead of worth nothing.
    const gaps = await database.asUser(first, (db) => getPriceGaps(db));
    expect(gaps).toEqual([{ asset: "BTC", pricedFrom: daysAgo(364) }]);
    expect((await database.asUser(first, (db) => getHoldings(db, daysAgo(450))))[0]).toMatchObject({ units: 2, price: null });

    const second = await holder(coin("BTC", "bitcoin"));
    expect(await refresh(second)).toEqual({ added: 0, failed: [] });
    expect(asked).toHaveLength(2);
    expect((await database.asUser(second, (db) => getHoldings(db, TODAY)))[0].price).toBe(999);
  });

  test("later only the days since are fetched, and nothing when there are none", async () => {
    coins = [{ id: 2, name: "Later", slug: "later", symbol: "LTR", cmc_rank: 5, price: 1000 }];
    const me = await holder(coin("LTR", "later"));
    await refresh(me);
    await age("7 hours");
    asked = [];
    expect(await refresh(me)).toEqual({ added: 0, failed: [] });
    expect(asked).toEqual([]);
    await system("delete from prices p using asset_codes c where c.asset_id = p.asset_id and c.code = 'later' and on_date > $1", [daysAgo(4)]);
    await age("7 hours");
    expect(await refresh(me)).toEqual({ added: 4, failed: [] });
    expect(asked).toHaveLength(1);
  });

  test("two people looking at once ask once", async () => {
    coins = [{ id: 3, name: "Twins", slug: "twins", symbol: "TWN", cmc_rank: 5, price: 1000 }];
    const [one, two] = [await holder(coin("TWN", "twins")), await holder(coin("TWN", "twins"))];
    await Promise.all([refresh(one), refresh(two)]);
    expect(asked.map(({ pathname }) => pathname).sort()).toEqual(["/v3/cryptocurrency/quotes/historical", "/v3/cryptocurrency/quotes/latest"]);
  });

  test("two coins with one ticker keep their own prices", async () => {
    coins = [
      { id: 10, name: "Cat Coin", slug: "cat-coin", symbol: "CAT", cmc_rank: 20, price: 800 },
      { id: 11, name: "Catalyst", slug: "catalyst", symbol: "CAT", cmc_rank: 900, price: 500 },
    ];
    // CoinGecko's id is not what CoinMarketCap calls it, so only the price can tell.
    await quoteFor(coin("CAT", "catalyst-network"), 510);
    const me = await holder(coin("CAT", "catalyst-network"));
    const other = await holder(coin("CAT", "cat-coin"));
    await refresh(me);
    await refresh(other);
    expect([await symbolOf("catalyst-network"), await symbolOf("cat-coin")]).toEqual(["11", "10"]);
  });

  test("no price is better than another coin's: neither a wrong price nor a bare ticker will do", async () => {
    coins = [{ id: 20, name: "Imposter", slug: "imposter", symbol: "FOO", cmc_rank: 3, price: 700 }];
    await quoteFor(coin("FOO", "foo-real"), 2);
    const me = await holder(coin("FOO", "foo-real"));
    const unnamed = await holder(coin("FOO"));
    await refresh(me);
    await refresh(unnamed);
    expect(await symbolOf("foo-real")).toBeNull();
    expect(asked.every(({ pathname }) => pathname.endsWith("latest"))).toBe(true);
    const count = asked.length;
    await refresh(me);
    expect(asked).toHaveLength(count);
    await age("8 days");
    await refresh(me);
    expect(asked).toHaveLength(count + 1);
  });

  test("a market that's down is tried again in an hour, and what was known stands", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    coins = [{ id: 30, name: "Sturdy", slug: "sturdy", symbol: "STR", cmc_rank: 3, price: 700 }];
    await quoteFor(coin("STR", "sturdy"), 690);
    const me = await holder(coin("STR", "sturdy"));
    status = 429;
    await refresh(me);
    expect((await database.asUser(me, (db) => getHoldings(db, TODAY)))[0].price).toBe(690);
    status = 200;
    asked = [];
    await refresh(me);
    expect(asked).toEqual([]);
    await age("61 minutes");
    expect((await refresh(me)).added).toBe(364);
    warn.mockRestore();
  });

  test("a coin known by its ticker gets its id later, and stays the same coin", async () => {
    const [before] = (await findAssets(database, [coin("OLD")])).values();
    const [after] = (await findAssets(database, [coin("OLD", "old-coin")])).values();
    expect(after).toBe(before);
    const [other] = (await findAssets(database, [coin("OLD", "newer-coin")])).values();
    expect(other).not.toBe(before);
  });
});

test("Lunch Money's coin ids come along, for past months too", () => {
  const data: LunchMoneyData = {
    me: { primary_currency: "cad" }, manualAccounts: [], plaidAccounts: [], cryptoSynced: [], categories: [], transactions: [],
    cryptoManual: [{ id: 1, name: "Mine", symbol: "btc", balance: "0.5", to_base: 5000, coingecko_id: "bitcoin" }],
    balanceHistory: [{
      source: { type: "crypto_manual", crypto_manual_id: 1, symbol: "btc" },
      balances: [{ type: "historical", month: "2025-01", balance: "40000", crypto_balance: "0.4" }],
    }],
  };
  const { balances } = readLunchMoneyData(data, TODAY);
  expect(balances.map(({ asset, units }) => [asset.coinId, units])).toEqual([["bitcoin", 0.5], ["bitcoin", 0.4]]);
});
