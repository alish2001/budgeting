import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ensureHistory, useAccountCount } from "@/lib/account-read";
import type { AgentAccess } from "@/lib/agent/access";
import { findMistake, savesInLab, toolsFor, toReply, type AgentTool } from "@/lib/agent/tools";
import { offerTools } from "@/lib/agent/web-mcp";
import { createDriver, type Question } from "@/lib/assistant/drive";
import { flyHome, pointAt } from "@/lib/assistant/stage";
import type { ToolInput, ToolResult } from "@/lib/assistant/tools";
import type { Asked } from "@/lib/assistant/use-assistant";
import { useBudget } from "@/lib/budget-context";
import { useDashboardView } from "@/lib/url-state";

/** A question nobody answers is a no, so an agent never waits forever. */
const PATIENCE_MS = 120_000;

/** Offers the page's tools to the person's own agent, and carries out what it calls. */
export function useAgent(access: AgentAccess) {
  const budget = useBudget();
  const view = useDashboardView();
  const total = useAccountCount();
  const latest = useRef({ budget, view, total });
  useLayoutEffect(() => {
    latest.current = { budget, view, total };
  });
  const [asked, setAsked] = useState<Asked | null>(null);
  /** What it's doing right now. */
  const [doing, setDoing] = useState<string | null>(null);

  useEffect(() => {
    const off = new AbortController();
    /** Goes off when the agent gives up, or when the person switches it off. */
    let current = off.signal;
    let queue: Promise<unknown> = Promise.resolve();

    const ask = (question: Question) =>
      new Promise<boolean>((resolve) => {
        const signal = current;
        const answer = (isAllowed: boolean) => {
          window.clearTimeout(timer);
          signal.removeEventListener("abort", refuse);
          setAsked(null);
          resolve(isAllowed);
        };
        const refuse = () => answer(false);
        const timer = window.setTimeout(refuse, PATIENCE_MS);
        if (signal.aborted) return refuse();
        signal.addEventListener("abort", refuse);
        setAsked({ ...question, answer });
      });

    const driver = createDriver({
      budget: () => latest.current.budget,
      page: () => latest.current.view,
      apply: (change) => flushSync(change),
      // Whatever our own assistant may do by itself, somebody else's always asks
      isManual: () => true,
      isStopped: () => current.aborted,
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      ask,
    });

    async function carryOut({ runs, schema }: AgentTool, input: unknown): Promise<ToolResult> {
      const mistake = findMistake(schema, input);
      if (mistake) return { did: "That didn’t work", problem: mistake };
      if (!runs) {
        const { budget: now, total: all } = latest.current;
        const isPartial = all > now.spending.transactions.length;
        return {
          did: "Looked at the plan",
          screen: driver.describeScreen(),
          ...(isPartial && { purchases: `The purchases counted above are only some of the ${all} in the account. query_purchases looks through all of them.` }),
        };
      }
      if (runs === "try_in_lab" && savesInLab(input as ToolInput<"try_in_lab">)) {
        const { name } = input as ToolInput<"try_in_lab">;
        if (access !== "change") return { did: "That didn’t work", problem: "This would be saved in Lab, and the person only lets you look. A purchase, car, home or new monthly cost can be tried without saving." };
        if (!await ask({ title: `Save ${name} in Lab?`, lines: ["It can be removed there again."], yes: "Save" })) {
          return { did: "Left it as it was", cancelled: true };
        }
      }
      const needsHistory = runs === "query_purchases" || runs === "organize_purchases" ||
        (runs === "show" && (input as ToolInput<"show">).page === "explore");
      if (needsHistory && !await ensureHistory().catch(() => false)) return { did: "That didn’t work", problem: "Couldn’t load the purchase history. Please try again." };
      return driver.run(runs, input);
    }

    // One after the other, in the order they came
    const run = (tool: AgentTool, input: unknown, signal?: AbortSignal) => {
      const turn = queue.then(async () => {
        current = signal ? AbortSignal.any([off.signal, signal]) : off.signal;
        if (current.aborted) return toReply({ did: "Stopped", problem: "It was stopped." });
        setDoing(tool.title);
        const { beginRun, endRun } = latest.current.budget;
        if (!tool.isReadOnly) beginRun(crypto.randomUUID(), "Your agent’s change");
        try {
          return toReply(await carryOut(tool, input));
        } finally {
          if (!tool.isReadOnly) endRun();
          pointAt(null);
          flyHome();
          setDoing(null);
        }
      });
      queue = turn.catch(() => undefined);
      return turn;
    };

    void offerTools(toolsFor(access), run, off.signal);
    return () => off.abort();
  }, [access]);

  return { asked, doing };
}
