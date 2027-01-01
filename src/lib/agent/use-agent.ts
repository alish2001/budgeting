import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useOwner } from "@/lib/account";
import { accountBooks } from "@/lib/account-books";
import { ensureHistory, hasHistory } from "@/lib/account-read";
import type { AgentAccess } from "@/lib/agent/access";
import { findMistake, savesInLab, toolsFor, toReply, type AgentTool } from "@/lib/agent/tools";
import { offerTools } from "@/lib/agent/web-mcp";
import { createDriver, type Question } from "@/lib/assistant/drive";
import { describePurchases } from "@/lib/assistant/look";
import { flyHome, pointAt } from "@/lib/assistant/stage";
import type { ToolInput, ToolResult } from "@/lib/assistant/tools";
import type { Asked } from "@/lib/assistant/use-assistant";
import { callApi } from "@/lib/api";
import { useBudget } from "@/lib/budget-context";
import { useDashboardView } from "@/lib/url-state";

/** A question nobody answers is a no, so an agent never waits forever. */
const PATIENCE_MS = 120_000;

/** Offers the page's tools to the person's own agent, and carries out what it calls. */
export function useAgent(access: AgentAccess) {
  const budget = useBudget();
  const view = useDashboardView();
  const ownerId = useOwner()?.id;
  const latest = useRef({ budget, view });
  useLayoutEffect(() => {
    latest.current = { budget, view };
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

    const makeDriver = (isInAccount: boolean) => createDriver({
      budget: () => latest.current.budget,
      books: isInAccount ? accountBooks : undefined,
      hasHistory,
      page: () => latest.current.view,
      apply: (change) => flushSync(change),
      // Whatever our own assistant may do by itself, somebody else's always asks
      isManual: () => true,
      isStopped: () => current.aborted,
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      ask,
    });

    // The account only answers questions about purchases for people who have our assistant.
    // For everyone else they're read into the page first, as Explore does
    const started = (async () => {
      const response = ownerId ? await callApi("/api/assistant").catch(() => null) : null;
      const isInAccount = Boolean(response?.ok && ((await response.json()) as { isOn?: boolean }).isOn);
      return { isInAccount, driver: makeDriver(isInAccount) };
    })();

    async function carryOut({ runs, schema }: AgentTool, input: unknown): Promise<ToolResult> {
      const mistake = findMistake(schema, input);
      if (mistake) return { did: "That didn’t work", problem: mistake };
      const { isInAccount, driver } = await started;
      if (!runs) {
        if (!isInAccount) await ensureHistory().catch(() => false);
        const purchases = isInAccount && await accountBooks.summarize().then(describePurchases, () => "Purchases: ask query_purchases");
        return { did: "Looked at the plan", screen: [driver.describeScreen(), purchases].filter(Boolean).join("\n") };
      }
      if (runs === "try_in_lab" && savesInLab(input as ToolInput<"try_in_lab">)) {
        const { name } = input as ToolInput<"try_in_lab">;
        if (access !== "change") return { did: "That didn’t work", problem: "This would be saved in Lab, and the person only lets you look. A purchase, car, home or new monthly cost can be tried without saving." };
        if (!await ask({ title: `Save ${name} in Lab?`, lines: ["It can be removed there again."], yes: "Save" })) {
          return { did: "Left it as it was", cancelled: true };
        }
      }
      // Explore draws every purchase
      const needsHistory = runs === "show" ? (input as ToolInput<"show">).page === "explore"
        : !isInAccount && (runs === "query_purchases" || runs === "organize_purchases");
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
  }, [access, ownerId]);

  return { asked, doing };
}
