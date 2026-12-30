import { refreshMarketPrices } from "@/backend/prices/market";
import { exchangeRates, stockMarket } from "@/backend/prices/sources";
import { lookUpStock } from "@/backend/prices/stocks";
import { today, withUser } from "@/backend/server";
import { cleanTicker } from "@/lib/stock-price";

/** About what a share costs, by ticker. */
export const GET = withUser(async ({ request, database, userId }) => {
  const ticker = cleanTicker(new URL(request.url).searchParams.get("ticker") ?? "");
  if (!ticker) return Response.json({ error: "Which ticker?" }, { status: 400 });
  const market = stockMarket();
  if (!market) return { problem: "off" };
  await refreshMarketPrices(database, [exchangeRates], today()).catch(() => null);
  return lookUpStock(database, market, ticker, today(), userId);
});
