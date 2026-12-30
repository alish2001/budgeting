import { beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import type { Database } from "@/backend/db";
import { createInPage } from "@/backend/in-page";
import { migrate } from "@/backend/migrations";
import { tokenizedStocks } from "@/backend/prices/coin-market-cap";
import { lookUpStock } from "@/backend/prices/stocks";
import { cleanTicker } from "@/lib/stock-price";

const TODAY = new Date().toISOString().slice(0, 10);
let assets: Record<string, unknown>[] = [];
let asked: string[] = [];
let status = 200;
const stock = (rwa_id: number, symbol: string, prices: (number | null)[], rest: object = {}) =>
  ({ rwa_id, symbol, name: `${symbol} Corp`, asset_type: "stock", primary_exchange: "NASDAQ", tokens: prices.map((price) => ({ price })), ...rest });

/** CoinMarketCap's real-world assets, as far as its published SDK describes them. */
const market = tokenizedStocks({
  key: "made-up",
  read: (async (address: string) => {
    const { pathname, searchParams } = new URL(address);
    asked.push(pathname.replace("/v5/real-world-assets/", ""));
    if (status !== 200) return Response.json({}, { status });
    const found = assets.filter(({ symbol, rwa_id }) => symbol === searchParams.get("symbol") || String(rwa_id) === searchParams.get("rwa_id"));
    // The real one does this when it knows none of them.
    if (!found.length) return Response.json({}, { status: 400 });
    return Response.json({ data: { rwa_assets: found.map((asset) => (pathname.endsWith("info") ? { ...asset, tokens: undefined } : { ...asset, primary_exchange: undefined })) } });
  }) as unknown as typeof fetch,
});

let database: Database;
beforeAll(async () => {
  database = await createInPage();
  await migrate(database);
}, 30_000);
beforeEach(() => {
  assets = [];
  asked = [];
  status = 200;
});
const lookUp = (ticker: string, who = "someone") => lookUpStock(database, market, ticker, TODAY, who);
const age = () => database.asSystem((db) => db.query("update price_rules set checked_at = now() - interval '7 hours'"));

test("the first person to ask has it fetched, and the next gets it from here", async () => {
  await database.asSystem((db) => db.query("insert into prices (asset_id, on_date, price, source) select id, $1, 0.8, 'test' from assets where symbol = 'CAD'", [TODAY]));
  assets = [stock(2, "NVDA", [180, 180.4, null, 1810])];
  const answer = { found: [{ symbol: "NVDA", name: "NVDA Corp", price: 180.4, currency: "USD", inCad: 1.25, on: TODAY, credit: { name: "CoinMarketCap", url: "https://coinmarketcap.com" } }] };
  expect(await lookUp("NVDA")).toEqual(answer);
  expect(asked).toEqual(["info", "quotes/latest"]);
  expect(await lookUp("NVDA", "someone else")).toEqual(answer);
  expect(asked).toHaveLength(2);
  await age();
  assets = [stock(2, "NVDA", [190])];
  expect(await lookUp("NVDA")).toMatchObject({ found: [{ price: 190 }] });
  expect(asked).toHaveLength(3);
});

test("no price when it isn't clear whose it is, or what a share costs", async () => {
  assets = [
    stock(10, "TWO", [5]), stock(11, "TWO", [50]),
    stock(12, "LON", [5], { primary_exchange: "London Stock Exchange" }),
    stock(13, "PRIV", [900], { primary_exchange: null }),
    stock(14, "MESS", [5, 50, 500]),
    stock(15, "GOLD", [4000], { asset_type: "commodity", primary_exchange: null }),
    stock(16, "NONE", []),
  ];
  for (const ticker of ["TWO", "LON", "PRIV", "MESS", "GOLD", "NONE", "SHOP.TO"]) expect(await lookUp(ticker)).toEqual({ found: [] });
  const count = asked.length;
  await lookUp("SHOP.TO");
  expect(asked).toHaveLength(count);
  assets = [stock(20, "FNDS", [600], { asset_type: "etf", primary_exchange: null })];
  expect(await lookUp("FNDS")).toMatchObject({ found: [{ price: 600 }] });
});

test("an older price stands when the market is down, and one person can't use up the calls", async () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  assets = [stock(30, "OLD", [70])];
  await lookUp("OLD", "busy");
  await age();
  status = 429;
  expect(await lookUp("OLD", "busy")).toMatchObject({ found: [{ price: 70, on: TODAY }] });
  expect(await lookUp("NEWER", "busy")).toEqual({ problem: "failed" });
  for (let i = 0; i < 40; i += 1) await lookUp("NEWER", "busy");
  expect(asked).toHaveLength(31);
  warn.mockRestore();
});

test("tickers as people type them", () => {
  expect(["nvda", " $brk.b ", "", "a price", "<b>"].map(cleanTicker)).toEqual(["NVDA", "BRK.B", null, null, null]);
});
