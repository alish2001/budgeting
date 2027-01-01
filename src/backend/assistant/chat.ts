import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  safeValidateUIMessages,
  streamText,
  toUIMessageStream,
  type ModelMessage,
} from "ai";
import { book, settle, type Limits, type Refusal } from "@/backend/assistant/access";
import type { AssistantModel, Effort } from "@/backend/assistant/model";
import type { Database } from "@/backend/db";
import { ASSISTANT_PROMPT } from "@/lib/assistant/prompt";
import { assistantTools, type AssistantMessage } from "@/lib/assistant/tools";

/** Room to sort a page of shops in one go, and to think before it. */
const MOST_OUTPUT: Record<Effort, number> = { none: 6_000, low: 8_000, medium: 12_000, high: 20_000, xhigh: 32_000 };
/** Bytes of conversation. The app sends less; anything longer didn't come from it. */
const MOST_INPUT = 240_000;
/** A picture from a file, as the page makes them: a JPEG of at most this many characters of base64. */
const MOST_PICTURE = 900_000;
const MOST_PICTURES = 4;
/** More than any provider counts for a picture of that size. */
const PICTURE_TOKENS = 10_000;
/** Steps for one request, so a model going round in circles stops. */
export const MOST_STEPS = 40;
/** Tools and prompt, which every request carries. */
const FIXED_BYTES = 36_000;

export const REFUSALS: Record<Refusal, string> = {
  off: "The assistant isn’t switched on for your account.",
  person: "You’ve used this month’s share of the assistant. It’s back on the 1st.",
  everyone: "The assistant has reached its limit for this month. It’s back on the 1st.",
};

export const refuse = (error: string, status: number) => Response.json({ error }, { status });

/**
 * What providers attach for themselves (their own ids, hidden thinking) only holds while a
 * conversation stays with one model and nothing before it changes. Neither is so here.
 */
const withoutExtras = (messages: AssistantMessage[]): AssistantMessage[] =>
  messages.map((message) => ({
    ...message,
    parts: message.parts.flatMap((part) => {
      if (part.type === "reasoning") return [];
      const kept = { ...part } as Record<string, unknown>;
      for (const extra of ["providerMetadata", "callProviderMetadata", "resultProviderMetadata"]) delete kept[extra];
      return [kept as typeof part];
    }),
  }));

/** Pages had other names in conversations from a tab that was opened before a release. */
function withNewNames(messages: unknown): unknown {
  if (!Array.isArray(messages)) return messages;
  return messages.map((message) => (!Array.isArray(message?.parts) ? message : {
    ...message,
    parts: message.parts.map((part: { type?: unknown; input?: { page?: unknown } } | null) => {
      if (part?.type !== "tool-show") return part;
      const { page } = part.input ?? {};
      return page === "transactions" ? { ...part, input: { ...part.input, page: "overview" } }
        : page === "explore" ? { ...part, input: { ...part.input, page: "flow", side: "actual" } } : part;
    }),
  }));
}

/** Pictures from files, which count by how many there are. Null when they aren't what the page sends. */
function findPictures(messages: unknown): string[] | null {
  if (!Array.isArray(messages)) return [];
  const found = messages.flatMap((message) => (Array.isArray(message?.parts) ? message.parts : []))
    .flatMap((part: { type?: unknown; output?: { pictures?: unknown } } | null) => (part?.type === "tool-read_file" ? part.output?.pictures ?? [] : []))
    .map((picture: { data?: unknown } | null) => picture?.data);
  const isFine = found.length <= MOST_PICTURES && found.every((data) => typeof data === "string" && data.length <= MOST_PICTURE && /^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(data));
  return isFine ? (found as string[]) : null;
}

/** The screen goes in with the latest message only: older ones show a site that has changed since. */
function withScreen(messages: AssistantMessage[]): AssistantMessage[] {
  const last = messages.findLastIndex(({ role }) => role === "user");
  return messages.map((message, index) =>
    index === last && message.metadata?.screen
      ? { ...message, parts: [{ type: "text", text: `<screen>\n${message.metadata.screen.replaceAll("</screen>", "")}\n</screen>` }, ...message.parts] }
      : message);
}

export async function answer(
  { database, userId, body, chosen, limits }: {
    database: Database; userId: string; body: unknown; chosen: AssistantModel; limits: Limits;
  },
): Promise<Response> {
  const raw = body && typeof body === "object" && "messages" in body ? body.messages : null;
  const pictures = findPictures(raw);
  if (!pictures) return refuse("Those pictures can’t be read. Start a new conversation and attach fewer.", 413);
  const bytes = Buffer.byteLength(JSON.stringify(raw ?? null)) - pictures.reduce((sum, { length }) => sum + length, 0);
  if (bytes > MOST_INPUT) return refuse("This conversation has become too long. Start a new one.", 413);
  const checked = await safeValidateUIMessages<AssistantMessage>({ messages: withNewNames(raw), tools: assistantTools });
  // Only the server says what the assistant is told to be
  if (!checked.success || checked.data.some(({ role }) => role === "system")) return refuse("That isn’t a conversation.", 400);
  const messages = checked.data;
  const lastAsked = messages.findLastIndex(({ role }) => role === "user");
  if (lastAsked === -1) return refuse("That isn’t a conversation.", 400);
  const steps = messages.slice(lastAsked).flatMap(({ parts }) => parts).filter(({ type }) => type === "step-start").length;
  if (steps >= MOST_STEPS) return refuse("That took more steps than I’m allowed. Ask me to carry on if it isn’t finished.", 429);

  const { price, effort } = chosen;
  const mostOutput = MOST_OUTPUT[effort];
  // Few tokens are shorter than two bytes, so this is more than it can come to
  const most = ((bytes + FIXED_BYTES) / 2 + pictures.length * PICTURE_TOKENS) * price.input * 1.25 + mostOutput * price.output;
  const booking = await book(database, userId, { model: chosen.id, most, limits });
  if ("refused" in booking) return refuse(REFUSALS[booking.refused], booking.refused === "off" ? 403 : 429);

  const conversation: ModelMessage[] = await convertToModelMessages(withScreen(withoutExtras(messages)), {
    tools: assistantTools,
    // Stopped halfway: the model never hears back about those
    ignoreIncompleteToolCalls: true,
  });
  const result = streamText({
    model: chosen.model,
    // Anthropic only caches what it's told to; others do it by themselves and ignore this
    instructions: { role: "system", content: ASSISTANT_PROMPT, providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } },
    messages: conversation,
    tools: assistantTools,
    maxOutputTokens: mostOutput,
    reasoning: effort,
    // Nothing about anyone's money is kept for later at OpenAI
    providerOptions: { openai: { store: false } },
    maxRetries: 1,
    onEnd: async ({ usage }) => {
      const input = usage.inputTokens ?? 0;
      const output = usage.outputTokens ?? 0;
      // No figures from the provider: the booking stands
      if (input === 0 && output === 0 && !chosen.isStandIn) return;
      const { cacheReadTokens: read = 0, cacheWriteTokens: written = 0 } = usage.inputTokenDetails ?? {};
      // Writing to the cache costs a quarter more
      const cost = (input - read + written * 0.25) * price.input + read * price.cached + output * price.output;
      await settle(database, booking.id, { input, output, cost });
    },
    onError: ({ error }) => {
      // Never the conversation: it's someone's money
      console.error("Assistant:", error instanceof Error ? `${error.name}: ${error.message.slice(0, 300)}` : "failed");
    },
  });
  // Finishes even when the person closes the page, so what it cost is written down
  void result.consumeStream();
  return createUIMessageStreamResponse({
    headers: { "cache-control": "no-store" },
    stream: toUIMessageStream({
      stream: result.stream,
      originalMessages: messages,
      sendReasoning: false,
      onError: () => "The AI provider didn’t answer. Try again in a moment.",
    }),
  });
}
