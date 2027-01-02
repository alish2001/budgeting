import type { LanguageModelV4, LanguageModelV4Prompt, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { ToolName } from "@/lib/assistant/tools";
import { guessAssetKind } from "@/lib/assets";
import { guessTemplate } from "@/lib/lab";

/**
 * Not an AI: a few patterns that turn a sentence into the same tool calls a real model
 * would make. It lets the whole path be tried and tested without a provider, a key or a
 * bill. It knows the sentences in HELP and says so for anything else.
 */

type Call = { tool: ToolName; input: object };
type Step = { say?: string; calls?: Call[] };
type Result = { tool: string; output: Record<string, unknown> };

const HELP = `I’m a stand-in, not an AI yet, so I only know sentences like these:
- Add condo 520k, TFSA 34k and car 18k to my assets
- Can I buy a kayak for $2,400?
- How much did I spend on coffee?
- Show me what I spend a month
- Is this a normal month?
- Put all my Tim Hortons under Dining out
- Where will I be in 10 years?
- Show my food in Flow
- What was I worth on 2024-03-15?
- Import this file
- What’s in this file?
- Remove the kayak`;

const toAmount = (text: string): number => {
  const [, digits, unit = ""] = text.replace(/[$,\s]/g, "").match(/^([\d.]+)(k|m)?/i) ?? [];
  return Number(digits ?? 0) * (/k/i.test(unit) ? 1_000 : /m/i.test(unit) ? 1_000_000 : 1);
};
const capital = (text: string) =>
  text.trim().replace(/^(?:an?|my|the|some)\s+/i, "").replace(/^./, (first) => first.toUpperCase());
const AMOUNT = String.raw`\$?\s?[\d][\d,.]*\s?[km]?\b`;

/** "condo 520k, TFSA at $34,000 and a car worth 18k" */
function readList(text: string): { name: string; amount: number }[] {
  const entry = new RegExp(String.raw`([\p{L}][\p{L}'’ -]*?)\s*(?:worth|at|for|of|:)?\s*(${AMOUNT})`, "giu");
  return [...text.matchAll(entry)].map(([, name, amount]) => ({
    name: capital(name.replace(/^(?:and|,)\s+/i, "")),
    amount: toAmount(amount),
  }));
}

const money = (value: unknown) => `$${Math.round(Number(value ?? 0)).toLocaleString("en-US")}`;

const firstAnswer = ({ output }: Result) =>
  (output.answers as { count: number; total: number; perMonth: number; rows: string[] }[])[0];

export function planStep(said: string, results: Result[], screen: string): Step {
  const text = said.trim().replace(/[?.!]+$/, "");
  const last = results.at(-1);
  if (last && "problem" in last.output) return { say: String(last.output.problem) };

  const file = screen.match(/^(f\d+) "(?![\s\S]*^f\d+ ")/m)?.[1];
  if (file && /^(?:import|add) (?:this|it|these|the file)\b/i.test(text)) {
    if (!last) return { say: "Adding those now.", calls: [{ tool: "add_purchases", input: { file } }] };
    return { say: `**${last.output.added}** added, ${last.output.alreadyThere} were there already.` };
  }
  if (file && /\b(?:this|these|the) ?(?:file)?$/i.test(text)) {
    if (!last) return { calls: [{ tool: "read_file", input: { file } }] };
    const { text: lines, pictures } = last.output as { text?: string; pictures?: unknown[] };
    return { say: pictures ? "I got a picture." : `It begins with “${lines?.split("\n")[0]}”.` };
  }

  const buy = text.match(new RegExp(String.raw`(?:can|should|could) i (?:buy|get|afford) (.+?) (?:for|at) (${AMOUNT})`, "i"));
  if (buy) {
    if (last) return { say: String(last.output.summary ?? "There it is.") };
    const name = capital(buy[1]);
    const kind = guessTemplate(name);
    const amount = toAmount(buy[2]);
    const loan =
      kind === "home" ? { down: amount * 0.2, months: 300 }
      : kind === "car" ? { down: Math.round(amount / 7), months: 60 }
      : undefined;
    return {
      say: "Let me play that through in Lab.",
      calls: [{ tool: "try_in_lab", input: { name, kind, amount, ...(loan && { loan }) } }],
    };
  }

  if (/\bassets?\b|\bi own\b/i.test(text) && /\badd\b|\bi own\b/i.test(text)) {
    if (last) return { say: "Done. Your net worth has them now, and Future follows along." };
    const assets = readList(text.replace(/^.*?\b(?:add|own)\b\s*/i, "")).map(({ name, amount }) => ({
      do: "add", what: "asset", name, amount, kind: guessAssetKind(name) ?? "other",
    }));
    if (assets.length > 0) return { say: "Adding those now.", calls: [{ tool: "change_plan", input: { changes: assets } }] };
  }

  const move = text.match(/^(?:put|move|sort) (?:all )?(?:my |the )?(.+?) (?:under|in|into|to) (.+)$/i);
  if (move) {
    if (!last) {
      return { say: "Finding those first.", calls: [{ tool: "query_purchases", input: { queries: [{ text: move[1], group: "shop", show: 100 }] } }] };
    }
    if (last.tool !== "query_purchases") return { say: "Moved. New ones from there will follow." };
    const shops = firstAnswer(last).rows.map((row) => row.split(" | ")[0]);
    if (shops.length === 0) return { say: `I couldn’t find any purchases for ${move[1]}.` };
    return { calls: [{ tool: "organize_purchases", input: { groups: [{ shops, to: capital(move[2]) }] } }] };
  }

  const present = /normal month|usual month/i.test(text)
    ? { title: "A usual month", as: "usual month" }
    : /per month|a month|break ?down|wants? (?:versus|vs|or|and)|spend the most/i.test(text) && /spen[dt]|break|need|stuff/i.test(text)
      ? { title: /want/i.test(text) ? "Wants and needs" : "What you spend a month", as: "breakdown" }
      : null;
  if (present) {
    const group = /want/i.test(text) ? "need" : "kind";
    if (!last) return { say: "Let me look.", calls: [{ tool: "query_purchases", input: { queries: [{ group, present, show: 10 }] } }] };
    const { rows, perMonth } = firstAnswer(last);
    const [first] = rows.map((row) => row.split(" | "));
    return { say: present.as === "breakdown" ? `About **${money(perMonth)}** a month in all. **${first?.[0]}** is the biggest part.` : "That’s this month, inside where your months usually go." };
  }

  const sums = text.match(/^(?:what(?:’s|'s| is)|calculate) ([\d(][\d\s.,+*/^()%-]*)$/i);
  if (sums) {
    if (!last) return { calls: [{ tool: "calculate", input: { steps: [{ name: "answer", formula: sums[1].replaceAll(",", "") }] } }] };
    return { say: `**${(last.output.results as { answer: number }).answer.toLocaleString("en-US")}**` };
  }

  const spend = text.match(/how much (?:did|have|do) i (?:spend|spent) (?:on|at) (.+)$/i);
  if (spend) {
    if (!last) return { calls: [{ tool: "query_purchases", input: { queries: [{ text: spend[1], group: "shop" }] } }] };
    const { count, total } = firstAnswer(last);
    return {
      say: count > 0
        ? `**${money(total)}** on ${spend[1]}, over ${count} purchases.`
        : `I don’t see any purchases for ${spend[1]}.`,
    };
  }

  const years = text.match(/(?:be|have|worth)\b.*?(\d+) years?/i);
  if (years) {
    if (!last) return { calls: [{ tool: "look_ahead", input: { years: [Number(years[1])] } }] };
    const [point] = last.output.points as { netWorth: number }[];
    return { say: `About **${money(point.netWorth)}** in today’s dollars, if things carry on as planned.` };
  }

  const then = text.match(/(?:worth|rewind)\b.*?(20\d{2}-\d{2}-\d{2})/i);
  if (then) {
    if (!last) return { say: "Let me go back to that.", calls: [{ tool: "show", input: { page: "rewind", day: then[1] } }] };
    return { say: `It was **${money(last.output.netWorth)}** then, and it’s **${money(last.output.netWorthToday)}** today.` };
  }

  const show = text.match(/^(?:show|open)(?: me)?(?: my)? (.+?)(?: in flow)?$/i);
  if (show) {
    if (last) return { say: "Here you go." };
    const page = show[1].toLowerCase().match(/plan|^flow|future|lab|overview|rewind/)?.[0];
    if (page) return { calls: [{ tool: "show", input: { page } }] };
    const kind = /everything|spending/i.test(show[1]) ? [] : [capital(show[1])];
    return { calls: [{ tool: "show", input: { page: "flow", side: "actual", kind } }] };
  }

  const remove = text.match(/^(?:remove|delete) (.+)$/i);
  if (remove) {
    if (last) return { say: last.output.cancelled ? "Left as it was." : "Gone. Undo brings it back." };
    const wanted = `"${capital(remove[1]).toLowerCase()}"`;
    const line = screen.split("\n").find((entry) => entry.toLowerCase().includes(wanted));
    const ref = line?.match(/^\s*([a-z]\d+)\b/)?.[1];
    return ref ? { calls: [{ tool: "change_plan", input: { changes: [{ do: "remove", ref }] } }] } : { say: `I don’t see ${remove[1]} here.` };
  }

  if (/^undo\b/i.test(text)) return last ? { say: "Undone." } : { calls: [{ tool: "undo", input: {} }] };
  return { say: HELP };
}

function readPrompt(prompt: LanguageModelV4Prompt) {
  const from = prompt.findLastIndex(({ role }) => role === "user");
  const asked = prompt[from];
  const texts = asked?.role === "user" ? asked.content.flatMap((part) => (part.type === "text" ? [part.text] : [])) : [];
  const results = prompt.slice(from + 1).flatMap((message): Result[] => {
    if (message.role !== "tool") return [];
    return message.content.flatMap((part) => {
      if (part.type !== "tool-result") return [];
      const { output } = part;
      const value = output.type === "json"
        ? (output.value as Record<string, unknown>)
        : output.type === "content" ? { pictures: output.value.filter(({ type }) => type === "file") }
        : { problem: "value" in output ? String(output.value) : "That didn’t work." };
      return [{ tool: part.toolName, output: value }];
    });
  });
  const isScreen = (text: string) => text.startsWith("<screen>");
  return { said: texts.filter((text) => !isScreen(text)).join(" "), screen: texts.find(isScreen) ?? "", results };
}

const NO_USAGE = {
  inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 0, text: 0, reasoning: 0 },
};

export function createStandIn(): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider: "oversight",
    modelId: "stand-in",
    supportedUrls: {},
    doGenerate: () => Promise.reject(new Error("The stand-in only streams")),
    doStream: async ({ prompt }) => {
      const { said, results, screen } = readPrompt(prompt);
      const { say, calls = [] } = planStep(said, results, screen);
      const parts: LanguageModelV4StreamPart[] = [{ type: "stream-start", warnings: [] }];
      if (say) {
        parts.push({ type: "text-start", id: "said" });
        for (const delta of say.match(/\S+\s*/g) ?? []) parts.push({ type: "text-delta", id: "said", delta });
        parts.push({ type: "text-end", id: "said" });
      }
      for (const { tool, input } of calls) {
        parts.push({ type: "tool-call", toolCallId: crypto.randomUUID(), toolName: tool, input: JSON.stringify(input) });
      }
      parts.push({
        type: "finish",
        usage: NO_USAGE,
        finishReason: { unified: calls.length > 0 ? "tool-calls" : "stop", raw: undefined },
      });
      let index = 0;
      return {
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          // At about the pace of a quick model, so what it looks like is honest
          async pull(controller) {
            const part = parts[index++];
            if (!part) return controller.close();
            if (part.type === "text-delta") await new Promise((resolve) => setTimeout(resolve, 18));
            controller.enqueue(part);
          },
        }),
      };
    },
  };
}
