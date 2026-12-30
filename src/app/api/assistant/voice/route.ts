import { readLimits } from "@/backend/assistant/access";
import { endVoice, startVoice } from "@/backend/assistant/speech";
import { withUser } from "@/backend/server";

export const POST = withUser(async ({ request, database, userId }) => {
  const body = (await request.json().catch(() => null)) as { sdp?: unknown } | null;
  return startVoice({ database, userId, limits: readLimits(), sdp: body?.sdp });
});

export const DELETE = withUser(async ({ request, database, userId }) => {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "No such call" }, { status: 400 });
  await endVoice({ database, userId, id });
});
