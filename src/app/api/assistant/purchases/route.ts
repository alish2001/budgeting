import { getAccess } from "@/backend/assistant/access";
import { loadState, RevisionConflict } from "@/backend/plan-store";
import { carryOutChange, prepareChange, undoChanges } from "@/backend/purchases/change";
import { look, summarizePurchases } from "@/backend/purchases/look";
import { bookRequest, type BookRequest } from "@/backend/purchases/requests";
import { withUser } from "@/backend/server";
import type { Db } from "@/backend/db";
import { BooksProblem } from "@/lib/assistant/books";

export const maxDuration = 60;

/** What the assistant asks about purchases and does to them, in the database. */
export const POST = withUser(async ({ request, database, userId }) => {
  const asked = bookRequest.safeParse(await request.json().catch(() => null));
  if (!asked.success) return Response.json({ error: "Not a question about purchases" }, { status: 400 });
  // Taking something back has to work also after the assistant is switched off
  if (asked.data.do !== "undo" && !(await getAccess(database, userId)).isOn) {
    return Response.json({ error: "The assistant isn’t on for this account." }, { status: 403 });
  }
  try {
    return await database.asUser(userId, (db, spaceId) => answer(db, spaceId, asked.data));
  } catch (error) {
    if (error instanceof BooksProblem) return Response.json({ error: error.message }, { status: 422 });
    // Two of these at the same time: one was called off as a whole, and can be asked again
    const isInTheWay = ["40P01", "40001"].includes((error as { code?: string }).code ?? "");
    if (error instanceof RevisionConflict || isInTheWay) return Response.json({ error: "Changed meanwhile" }, { status: 409 });
    throw error;
  }
});

async function answer(db: Db, spaceId: string, asked: BookRequest): Promise<unknown> {
  switch (asked.do) {
    case "look": return look(db, spaceId, asked);
    case "summary": return summarizePurchases(db, spaceId);
    case "prepare": return prepareChange(db, spaceId, asked.change);
    case "change": return carryOutChange(db, spaceId, asked);
    case "undo": return undoChanges(db, spaceId, asked);
    case "rows": {
      const state = await loadState(db, spaceId, true, { month: null, offset: 0, limit: asked.ids.length, ids: asked.ids });
      return state && { revision: state.revision, transactions: state.spending.transactions, names: state.spending.names };
    }
  }
}
