import { hasMovedOn, loadState, RevisionConflict, saveState, type AppChanges } from "@/backend/plan-store";
import { refreshEstimates } from "@/backend/prices/estimates";
import { today, withUser } from "@/backend/server";
import { isRecord, normalizePlan, normalizeSavedBudget } from "@/lib/budget-normalize";
import { normalizeSpending } from "@/lib/spending";

/** The whole app state, put together from the tables; null when there is none yet. */
export const GET = withUser(({ database, userId }) => database.asUser(userId, loadState));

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
  const seen = isRecord(body.seen)
    ? Object.fromEntries(Object.entries(body.seen).filter((entry): entry is [string, number] => typeof entry[1] === "number"))
    : undefined;
  try {
    return await database.asUser(userId, async (db, spaceId) => {
      const saved = await saveState(db, spaceId, changes, { revision: body.revision as number, today: today(), seen });
      if (changes.currentPlan) await refreshEstimates(db, today());
      // The first save meets anything imported before it, and a loan or a car moves on by
      // itself: then the app needs to hear how things stand.
      const isNews = body.revision === 0 || (changes.currentPlan && (await hasMovedOn(db, spaceId, changes.currentPlan)));
      return { revision: saved, state: isNews ? await loadState(db, spaceId) : undefined };
    });
  } catch (error) {
    if (error instanceof RevisionConflict) return Response.json({ error: error.message }, { status: 409 });
    throw error;
  }
});
