import { getAccess, readLimits } from "@/backend/assistant/access";
import { answer } from "@/backend/assistant/chat";
import { chooseModel, listModels } from "@/backend/assistant/model";
import { canHear, canTalk } from "@/backend/assistant/speech";
import { withUser } from "@/backend/server";

export const maxDuration = 300;

/** Whether this person has the assistant, which models there are, and whether they may switch it on for others. */
export const GET = withUser(async ({ database, userId }) => {
  const access = await getAccess(database, userId);
  const models = listModels();
  const isOn = access.isOn && models.length > 0;
  return { isOn, canManage: access.canManage, isSetUp: models.length > 0, models: isOn ? models : [], canHear: isOn && canHear(), canTalk: isOn && canTalk() };
});

/** One step of a conversation. The browser runs the tools and comes back with the results. */
export const POST = withUser(async ({ request, database, userId }) => {
  const body = (await request.json().catch(() => null)) as { model?: unknown; effort?: unknown } | null;
  const chosen = chooseModel(body?.model, body?.effort);
  if (!chosen) return Response.json({ error: "The assistant isn’t set up on this site." }, { status: 503 });
  return answer({ database, userId, body, chosen, limits: readLimits() });
});
