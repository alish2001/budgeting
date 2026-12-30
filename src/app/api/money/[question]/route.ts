import { createMoneySource } from "@/backend/money-source";
import { today, withUser } from "@/backend/server";

export const POST = withUser(async ({ request, database, userId, params }) => {
  const questions = createMoneySource(database, userId, today()) as Record<string, (input: unknown) => Promise<unknown>>;
  if (!Object.hasOwn(questions, params.question)) return Response.json({ error: "Unknown question" }, { status: 404 });
  return questions[params.question](await request.json().catch(() => ({})));
});
