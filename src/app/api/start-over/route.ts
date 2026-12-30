import { today, withUser } from "@/backend/server";
import { startOver } from "@/backend/start-over";
import { isRecord } from "@/lib/budget-normalize";

/** Deletes everything the signed-in person has here. Has to be told what to do with their key. */
export const POST = withUser(async ({ request, database, userId }) => {
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body) || typeof body.keepKey !== "boolean") return Response.json({ error: "Say whether to keep the key" }, { status: 400 });
  await startOver(database, userId, { keepKey: body.keepKey, today: today() });
  return { ok: true };
});
