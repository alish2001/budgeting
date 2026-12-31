import { hasMovedOn, loadState, RevisionConflict, saveState, type AppChanges } from "@/backend/plan-store";
import { refreshEstimates } from "@/backend/prices/estimates";
import { today, withUser } from "@/backend/server";
import { isRecord, normalizePlan, normalizeSavedBudget } from "@/lib/budget-normalize";
import { readScope } from "@/lib/date-range";
import { normalizeSpending } from "@/lib/spending";

/** Unversioned requests are from older clients that replace the whole collection. */
export const GET = withUser(({ database, userId, request }) => database.asUser(userId, async (db, spaceId) => {
  const query = new URL(request.url).searchParams;
  const scope = query.get("scope");
  if (!scope) return loadState(db, spaceId);
  const offset = Number(query.get("offset"));
  if ((scope !== "all" && !readScope(scope)) || !Number.isSafeInteger(offset) || offset < 0) {
    return Response.json({ error: "Invalid page" }, { status: 400 });
  }
  const [plan] = await db.query<{ revision: number }>("select revision from plans where is_current for share");
  if (!plan) return null;
  if (Number(query.get("after")) === plan.revision) return new Response(null, { status: 304 });
  if (offset && Number(query.get("revision")) !== plan.revision) return new Response(null, { status: 409 });
  const limit = 1000;
  const state = await loadState(db, spaceId, true, { month: scope === "all" ? null : scope, offset, limit });
  if (!state) return null;
  const { transactions, names } = state.spending;
  const next = transactions.length === limit ? offset + limit : null;
  if (offset) return { transactions, names, next };
  const [total] = await db.query<{ count: number }>(
    "select count(*)::int as count from transactions t join assets a on a.id=t.asset_id where a.kind='currency' and t.kind not in ('trade','opening')");
  return { ...state, next, total: total.count };
}));

/** Saves what changed. 409 when another device saved first. */
export const PUT = withUser(async ({ request, database, userId }) => {
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body) || typeof body.revision !== "number") return Response.json({ error: "Not a change" }, { status: 400 });
  const changes: AppChanges = {};
  if (body.currentPlan !== undefined) {
    const plan = normalizePlan(body.currentPlan);
    if (!plan) return Response.json({ error: "Not a plan" }, { status: 400 });
    changes.currentPlan = plan;
  }
  if (Array.isArray(body.savedBudgets)) {
    changes.savedBudgets = body.savedBudgets.map(normalizeSavedBudget).filter((budget) => budget !== null);
  }
  if (body.spending !== undefined) changes.spending = normalizeSpending(body.spending);
  if (body.patch !== undefined) {
    const patch = body.patch;
    if (changes.spending || !isRecord(patch) || !Array.isArray(patch.upserts) || !Array.isArray(patch.deletes)
      || !patch.deletes.every((id) => typeof id === "string") || patch.upserts.length + patch.deletes.length > 1000
      || (patch.rules !== undefined && !isRecord(patch.rules))) {
      return Response.json({ error: "Invalid transaction changes" }, { status: 400 });
    }
    const log = normalizeSpending({ ...patch, transactions: patch.upserts });
    const ids = new Set([...log.transactions.map(row => row.id), ...patch.deletes]);
    if (ids.size !== patch.upserts.length + patch.deletes.length) {
      return Response.json({ error: "Invalid or duplicate transactions" }, { status: 400 });
    }
    changes.spending = log;
    changes.deletedIds = patch.deletes;
    changes.keepRules = patch.rules === undefined;
  }
  const seen = isRecord(body.seen)
    ? Object.fromEntries(Object.entries(body.seen).filter((entry): entry is [string, number] => typeof entry[1] === "number"))
    : undefined;
  try {
    return await database.asUser(userId, async (db, spaceId) => {
      const saved = await saveState(db, spaceId, changes, { revision: body.revision as number, today: today(), seen });
      if (changes.currentPlan) await refreshEstimates(db, today());
      // The first save meets anything imported before it, and a loan or a car moves on by
      // itself: then the app needs to hear how things stand.
      const compact = body.scoped === true || !!body.patch;
      const isNews = (body.revision === 0 && !compact) || (changes.currentPlan && (await hasMovedOn(db, spaceId, changes.currentPlan)));
      const currentPlan = isNews ? await loadState(db, spaceId, !compact) : undefined;
      return compact ? { revision: saved, currentPlan: currentPlan?.currentPlan } : { revision: saved, state: currentPlan };
    });
  } catch (error) {
    if (error instanceof RevisionConflict) return Response.json({ error: error.message }, { status: 409 });
    throw error;
  }
});
