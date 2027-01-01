import { createMoneySource } from "@/backend/money-source";
import { refreshMarketPrices } from "@/backend/prices/market";
import { marketSources } from "@/backend/prices/sources";
import { today, withUser } from "@/backend/server";

export const POST = withUser(async ({ request, database, userId, params }) => {
  const questions = createMoneySource(database, userId, today()) as Record<string, (input: unknown) => Promise<unknown>>;
  if (!Object.hasOwn(questions, params.question)) return Response.json({ error: "Unknown question" }, { status: 404 });
  // Rewind asks for this first. The first time someone needs a coin's past, it's fetched here.
  if (params.question === "history") await refreshMarketPrices(database, marketSources(), today(), userId).catch(() => null);
  return questions[params.question](await request.json().catch(() => ({})));
});
