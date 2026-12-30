import { loadPurchasePage } from "@/backend/plan-store";
import { withUser } from "@/backend/server";

/** Extend an existing account snapshot. A revision mismatch requires a fresh snapshot. */
export const GET = withUser(async ({ database, userId, request }) => {
  const params = new URL(request.url).searchParams;
  const month = params.get("month") ?? "";
  const offset = Number(params.get("offset"));
  const revision = Number(params.get("revision"));
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isSafeInteger(revision) || revision < 1) {
    return Response.json({ error: "Invalid month or revision" }, { status: 400 });
  }

  return database.asUser(userId, async (db, spaceId) => {
    const [plan] = await db.query<{ revision: number }>("select revision from plans where is_current for share");
    if (plan?.revision !== revision) return new Response(null, { status: 409 });
    return loadPurchasePage(db, spaceId, { month, offset, limit: 1000 });
  });
});
