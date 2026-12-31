import { loadPurchasePage } from "@/backend/plan-store";
import { withUser } from "@/backend/server";
import { readScope } from "@/lib/date-range";

/** Extend an existing account snapshot by a month, or by several as 2026-10..2026-12. A revision mismatch requires a fresh snapshot. */
export const GET = withUser(async ({ database, userId, request }) => {
  const params = new URL(request.url).searchParams;
  const month = params.get("month") ?? "";
  const offset = Number(params.get("offset"));
  const revision = Number(params.get("revision"));
  if (!readScope(month) || !Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isSafeInteger(revision) || revision < 1) {
    return Response.json({ error: "Invalid month or revision" }, { status: 400 });
  }

  return database.asUser(userId, async (db, spaceId) => {
    const [plan] = await db.query<{ revision: number }>("select revision from plans where is_current for share");
    if (plan?.revision !== revision) return new Response(null, { status: 409 });
    return loadPurchasePage(db, spaceId, { month, offset, limit: 1000 });
  });
});
