import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { createStandIn } from "@/backend/assistant/stand-in";

/** US dollars per million tokens, which is also millionths of a dollar per token. */
export interface Price {
  input: number;
  /** Input the provider still remembers from the last request. */
  cached: number;
  output: number;
}

export interface AssistantModel {
  model: LanguageModel;
  /** provider:model */
  id: string;
  /** No AI at all: made-up answers for trying the site out. */
  isStandIn: boolean;
  price: Price;
}

/** What a person can pick from. */
export interface ModelChoice {
  id: string;
  name: string;
}

type Settings = Record<string, string | undefined>;

const STAND_IN = "stand-in";

/** Prices from both providers' own pages, December 2026. The first one with a key is used unless someone picks another. */
const KNOWN: (ModelChoice & { price: Price })[] = [
  { id: "anthropic:claude-opus-5-6", name: "Claude Opus 5.6", price: { input: 4, cached: 0.2, output: 20 } },
  { id: "anthropic:claude-sonnet-5-6", name: "Claude Sonnet 5.6", price: { input: 2, cached: 0.1, output: 10 } },
  { id: "anthropic:claude-haiku-5-5", name: "Claude Haiku 5.5", price: { input: 0.1, cached: 0.01, output: 0.5 } },
  { id: "openai:gpt-6.2-sol", name: "GPT-6.2 Sol", price: { input: 2, cached: 0.1, output: 10 } },
  { id: "openai:gpt-6.1-terra", name: "GPT-6.1 Terra", price: { input: 1, cached: 0.05, output: 5 } },
  { id: "openai:gpt-6-luna", name: "GPT-6 Luna", price: { input: 0.1, cached: 0.01, output: 0.5 } },
];

/** Every provider is one line. `other` is anything that speaks OpenAI's format, such as OpenRouter or a model at home. */
const PROVIDERS: Record<string, { key: string; make: (model: string, apiKey: string, settings: Settings) => LanguageModel }> = {
  anthropic: { key: "ANTHROPIC_API_KEY", make: (model, apiKey) => createAnthropic({ apiKey })(model) },
  openai: { key: "OPENAI_API_KEY", make: (model, apiKey) => createOpenAI({ apiKey })(model) },
  google: { key: "GOOGLE_GENERATIVE_AI_API_KEY", make: (model, apiKey) => createGoogleGenerativeAI({ apiKey })(model) },
  other: {
    key: "ASSISTANT_OTHER_KEY",
    make: (model, apiKey, { ASSISTANT_OTHER_URL: baseURL = "" }) =>
      createOpenAICompatible({ name: "other", baseURL, apiKey, includeUsage: true })(model),
  },
};

const providerOf = (id: string) => {
  const name = id.split(":")[0];
  return Object.hasOwn(PROVIDERS, name) ? PROVIDERS[name] : undefined;
};

/**
 * A model we don't know, from settings: ASSISTANT_MODEL=google:some-model with
 * ASSISTANT_PRICE=1/5, in dollars per million tokens in and out. Without a price
 * nobody could keep to a limit, so then it isn't offered.
 */
function readOwn({ ASSISTANT_MODEL: id, ASSISTANT_PRICE = "" }: Settings): (typeof KNOWN)[number][] {
  if (!id || id === STAND_IN || KNOWN.some((known) => known.id === id)) return [];
  const [input, output] = ASSISTANT_PRICE.split("/").map(Number);
  if (!(input > 0) || !(output > 0)) {
    console.error("ASSISTANT_MODEL is ignored: it needs ASSISTANT_PRICE, such as 1/5");
    return [];
  }
  return [{ id, name: id.split(":").slice(1).join(":"), price: { input, cached: input, output } }];
}

/** The models that have a key, the one to start with first. */
export function listModels(settings: Settings = process.env): ModelChoice[] {
  const first = settings.ASSISTANT_MODEL;
  if (first === STAND_IN) return [{ id: STAND_IN, name: "Stand-in" }];
  const ready = [...readOwn(settings), ...KNOWN].filter(({ id }) => Boolean(settings[providerOf(id)?.key ?? ""]));
  ready.sort((a, b) => Number(b.id === first) - Number(a.id === first));
  // A preview without keys can still be tried
  if (ready.length === 0 && settings.VERCEL_ENV === "preview") return [{ id: STAND_IN, name: "Stand-in" }];
  return ready.map(({ id, name }) => ({ id, name }));
}

/** The model someone asked for, or the first one. Null when none is set up. */
export function chooseModel(wanted?: unknown, settings: Settings = process.env): AssistantModel | null {
  const offered = listModels(settings);
  const chosen = offered.find(({ id }) => id === wanted) ?? offered[0];
  if (!chosen) return null;
  const { id } = chosen;
  if (id === STAND_IN) return { model: createStandIn(), id, isStandIn: true, price: { input: 0, cached: 0, output: 0 } };
  const { price } = [...KNOWN, ...readOwn(settings)].find((known) => known.id === id)!;
  const { key, make } = providerOf(id)!;
  return { model: make(id.split(":").slice(1).join(":"), settings[key]!, settings), id, isStandIn: false, price };
}
