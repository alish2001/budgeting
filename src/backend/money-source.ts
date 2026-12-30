import type { Database } from "@/backend/db";
import { refreshEstimates } from "@/backend/prices/estimates";
import {
  addPastPurchase, getAccountFacts, getHoldings, getMoments, getPriceGaps, getSpendingByTag, getWorthHistory, type PastPurchase,
} from "@/backend/queries";
import { callApi } from "@/lib/api";

/**
 * Every question a screen can ask, by name. A page can answer them from a database
 * of its own, or send them to the server; the screen can't tell the difference.
 */
export function createMoneySource(database: Database, userId: string, today: string) {
  const ask = <Result>(work: Parameters<typeof database.asUser<Result>>[1]) => database.asUser(userId, work);
  return {
    history: ({ since, stepDays }: { since: string; stepDays: number }) =>
      ask((db) => getWorthHistory(db, since, today, Math.max(1, Math.round(stepDays)))),
    holdings: ({ on }: { on: string }) => ask((db) => getHoldings(db, on)),
    moments: () => ask((db) => getMoments(db)),
    priceGaps: () => ask((db) => getPriceGaps(db)),
    facts: () => ask((db) => getAccountFacts(db)),
    spending: (range: { since: string; until: string; within?: string | null }) => ask((db) => getSpendingByTag(db, range)),
    addPurchase: (purchase: PastPurchase) =>
      ask(async (db, spaceId) => {
        await addPastPurchase(db, spaceId, purchase, today);
        return refreshEstimates(db, today);
      }),
  };
}

export type MoneySource = ReturnType<typeof createMoneySource>;

/** The same questions, answered by the server for whoever is signed in. */
export function createRemoteSource(): MoneySource {
  const send = (question: string) => async (input: unknown = {}) => {
    const response = await callApi(`/api/money/${question}`, { method: "POST", body: input });
    if (!response.ok) throw new Error(`${question}: ${response.status}`);
    return response.json();
  };
  return {
    history: send("history"), holdings: send("holdings"), moments: send("moments"), priceGaps: send("priceGaps"), facts: send("facts"),
    spending: send("spending"), addPurchase: send("addPurchase"),
  };
}
