import type { Database } from "@/backend/db";
import { createMoneySource } from "@/backend/money-source";
import type { Past } from "@/backend/past";
import { refreshEstimates } from "@/backend/prices/estimates";
import { refreshMarketPrices } from "@/backend/prices/market";
import { marketSources, stockMarket } from "@/backend/prices/sources";
import { refreshHeldStocks } from "@/backend/prices/stocks";
import { today, withUser } from "@/backend/server";
import { PastProblem } from "@/lib/past-problem";

/** The first time someone needs a coin's past or a share's price, it's fetched here. Without an answer the last ones stand. */
async function followMarkets(database: Database, userId: string) {
  const stocks = stockMarket();
  const [market, shares] = await Promise.all([
    refreshMarketPrices(database, marketSources(), today(), userId).catch(() => null),
    stocks ? refreshHeldStocks(database, stocks, today(), userId).catch(() => 0) : 0,
  ]);
  // What's worked out runs up to the first price a market gave.
  if (market?.added || shares) await database.asUser(userId, (db) => refreshEstimates(db, today()));
}

/** Tabs from before loans had a past still send this. */
interface OldPurchase {
  kind: "property" | "vehicle" | "other"; name: string; boughtOn: string; price: number; worthNow: number | null;
  loan: { principal: number; annualRate: number; payment: number } | null;
}
const fromOld = ({ loan, ...rest }: OldPurchase): Past => ({
  ...rest, type: "thing", sold: null, loan: loan && { ...loan, isLine: false, down: null, months: null, perYear: 12, events: [] },
});

export const POST = withUser(async ({ request, database, userId, params }) => {
  const questions = createMoneySource(database, userId, today()) as Record<string, (input: unknown) => Promise<unknown>>;
  let input: unknown = await request.json().catch(() => ({}));
  let { question } = params;
  if (question === "addPurchase") {
    question = "savePast";
    input = fromOld(input as OldPurchase);
  }
  if (!Object.hasOwn(questions, question)) return Response.json({ error: "Unknown question" }, { status: 404 });
  if (question === "history" || question === "rewind") await followMarkets(database, userId);
  try {
    return await questions[question](input);
  } catch (error) {
    if (error instanceof PastProblem) return Response.json({ error: error.message }, { status: 422 });
    throw error;
  }
});
