import { readLimits } from "@/backend/assistant/access";
import { writeDown } from "@/backend/assistant/speech";
import { withUser } from "@/backend/server";

export const maxDuration = 60;

/** Speech in, text out. Nothing is kept. */
export const POST = withUser(async ({ request, database, userId }) =>
  writeDown({ database, userId, limits: readLimits(), audio: new Uint8Array(await request.arrayBuffer()) }));
