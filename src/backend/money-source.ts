import type { Database } from "@/backend/db";
import { getPlan, joinPast, listPast, readPast, removePast, savePast, type Past, type PastRef } from "@/backend/past";
import {
  getAccountFacts, getHoldings, getMoments, getPriceGaps, getSpendingByTag, getWorthHistory, getWorthSeries,
} from "@/backend/queries";
import { callApi } from "@/lib/api";
import { PastProblem } from "@/lib/past-problem";

/** About what a chart this wide can show. */
const REWIND_POINTS = 520;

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
    /** Everything Rewind shows, once: any day can be looked at without asking again. */
    rewind: () => ask(async (db) => ({
      ...(await getWorthSeries(db, today, REWIND_POINTS)), moments: await getMoments(db), gaps: await getPriceGaps(db), facts: await getAccountFacts(db),
    })),
    pastList: () => ask((db) => listPast(db, today)),
    past: (ref: PastRef) => ask((db) => readPast(db, ref)),
    savePast: (past: Past) => savePast(database, userId, past, today),
    removePast: (ref: PastRef) => removePast(database, userId, ref, today),
    joinPast: (two: { from: PastRef; into: PastRef }) => joinPast(database, userId, two, today),
    plan: () => ask((db, spaceId) => getPlan(db, spaceId)),
  };
}

export type MoneySource = ReturnType<typeof createMoneySource>;

/** The same questions, answered by the server for whoever is signed in. */
export function createRemoteSource(): MoneySource {
  const send = (question: string) => async (input: unknown = {}) => {
    const response = await callApi(`/api/money/${question}`, { method: "POST", body: input });
    // Something the person can put right
    if (response.status === 422) throw new PastProblem(((await response.json()) as { error: string }).error);
    if (!response.ok) throw new Error(`${question}: ${response.status}`);
    return response.json();
  };
  return {
    history: send("history"), holdings: send("holdings"), moments: send("moments"), priceGaps: send("priceGaps"), facts: send("facts"),
    spending: send("spending"), rewind: send("rewind"), pastList: send("pastList"), past: send("past"), savePast: send("savePast"), removePast: send("removePast"),
    joinPast: send("joinPast"), plan: send("plan"),
  };
}
