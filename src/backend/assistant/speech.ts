import { createOpenAI } from "@ai-sdk/openai";
import { transcribe } from "ai";
import { book, settle, settleByTime, type Limits } from "@/backend/assistant/access";
import { REFUSALS, refuse } from "@/backend/assistant/chat";
import type { Database } from "@/backend/db";
import { VOICE_MINUTES, VOICE_PROMPT } from "@/lib/assistant/prompt";

/**
 * Hearing and speaking, both by OpenAI: nobody else we have a key for does it. The voice
 * only listens and talks. Whatever has to be looked up or done goes to the same assistant
 * as in the chat, by way of the browser.
 */

const VOICE_MODEL = "gpt-live-1.2";
const DICTATION_MODEL = "gpt-transcribe";
/** Millionths of a dollar for a minute, as published in December 2026. */
const VOICE_MINUTE = 50_000;
const DICTATION_MINUTE = 4_500;
/** Bytes. More than two minutes of speech, and less than Vercel lets through. */
const MOST_AUDIO = 4_000_000;
/** The quietest a browser records, so a length worked out from it is never too short. */
const FEWEST_BYTES_A_SECOND = 2_000;

type Settings = Record<string, string | undefined>;
interface Asker { database: Database; userId: string; limits: Limits }

export const canHear = (settings: Settings = process.env) => Boolean(settings.OPENAI_API_KEY) || settings.ASSISTANT_MODEL === "stand-in";
export const canTalk = (settings: Settings = process.env) => Boolean(settings.OPENAI_API_KEY);

const refuseBooking = (refused: keyof typeof REFUSALS) => refuse(REFUSALS[refused], refused === "off" ? 403 : 429);
/** Never what was said: it's someone's money. */
const note = (what: string, error: unknown) =>
  console.error(`${what}:`, error instanceof Error ? `${error.name}: ${error.message.slice(0, 300)}` : "failed");

export async function writeDown({ database, userId, limits, audio }: Asker & { audio: Uint8Array }, settings: Settings = process.env): Promise<Response> {
  if (audio.byteLength === 0) return refuse("There was nothing to hear.", 400);
  if (audio.byteLength > MOST_AUDIO) return refuse("That was too long. Say it in parts.", 413);
  const longest = Math.min(300, audio.byteLength / FEWEST_BYTES_A_SECOND);
  const booking = await book(database, userId, { model: `openai:${DICTATION_MODEL}`, most: (longest / 60) * DICTATION_MINUTE, limits });
  if ("refused" in booking) return refuseBooking(booking.refused);
  if (settings.ASSISTANT_MODEL === "stand-in") return Response.json({ text: "What did I spend the most on this year?" });
  if (!settings.OPENAI_API_KEY) return refuse("Listening isn’t set up on this site.", 503);
  try {
    const { text, durationInSeconds } = await transcribe({
      model: createOpenAI({ apiKey: settings.OPENAI_API_KEY }).transcription(DICTATION_MODEL),
      audio,
      maxRetries: 1,
    });
    if (durationInSeconds) await settle(database, booking.id, { input: 0, output: 0, cost: (durationInSeconds / 60) * DICTATION_MINUTE });
    return Response.json({ text }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && error.name === "AI_NoTranscriptGeneratedError") return Response.json({ text: "" });
    note("Dictation", error);
    return refuse("That couldn’t be written down. Try again.", 502);
  }
}

/** Connects a browser straight to the voice. Our key stays here; what the voice is told to be does too. */
export async function startVoice({ database, userId, limits, sdp }: Asker & { sdp: unknown }, settings: Settings = process.env): Promise<Response> {
  if (typeof sdp !== "string" || sdp.length > 100_000) return refuse("That isn’t a call.", 400);
  if (!settings.OPENAI_API_KEY) return refuse("Talking isn’t set up on this site.", 503);
  const booking = await book(database, userId, { model: `openai:${VOICE_MODEL}`, most: VOICE_MINUTES * VOICE_MINUTE, limits });
  if ("refused" in booking) return refuseBooking(booking.refused);
  try {
    const { sdp: answer } = await createOpenAI({ apiKey: settings.OPENAI_API_KEY })
      .experimental_realtime(VOICE_MODEL, { api: "live" })
      .doCreateWebRTCSession({
        sdp,
        sessionConfig: {
          instructions: VOICE_PROMPT,
          providerOptions: {
            openai: {
              delegation: { type: "client" },
              store: false,
              client: {
                dataChannel: {
                  allowedClientEvents: ["session.close", "session.thinking.append", "session.commentary.append"],
                  allowedServerEvents: [
                    "session.started", "session.closed", "session.usage.updated", "session.delegation.created",
                    "session.input_transcript.delta", "session.output_transcript.delta", "error",
                  ].map((type) => ({ type })),
                },
              },
            },
          },
        },
      });
    return Response.json({ id: booking.id, sdp: answer }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    note("Voice", error);
    await settle(database, booking.id, { input: 0, output: 0, cost: 0 });
    return refuse("The voice didn’t answer. Try again in a moment.", 502);
  }
}

/** Counts by our own clock, never by what the browser says. A call nobody ends keeps its whole booking. */
export const endVoice = ({ database, userId, id }: Omit<Asker, "limits"> & { id: string }) =>
  settleByTime(database, { userId, id, aMinute: VOICE_MINUTE });
