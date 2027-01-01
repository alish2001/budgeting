import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls } from "ai";
import { createDriver, type Driver, type Question } from "@/lib/assistant/drive";
import { describePurchases } from "@/lib/assistant/look";
import { readSettings } from "@/lib/assistant/settings";
import { describeFiles, forgetFiles, type AttachedFile, type ReadFile } from "@/lib/assistant/files";
import { hideNumbers } from "@/lib/assistant/hide-numbers";
import { flyHome, pointAt, setBoard } from "@/lib/assistant/stage";
import type { AssistantMessage, ToolName } from "@/lib/assistant/tools";
import { forgetToken, getToken } from "@/lib/api";
import { accountBooks } from "@/lib/account-books";
import { accountPast } from "@/lib/account-past";
import { useBudget } from "@/lib/budget-context";
import { useDashboardView } from "@/lib/url-state";

/** Sent back to the AI. Earlier ones are forgotten, which also keeps each question cheap. */
const MOST_REMEMBERED = 30;

/** From a question of the person's on, without what the site looked like back then. */
export function trimConversation(messages: AssistantMessage[], screen?: string): AssistantMessage[] {
  let recent = messages.slice(-MOST_REMEMBERED);
  const first = recent.findIndex(({ role }) => role === "user");
  recent = recent.slice(Math.max(0, first));
  const latest = recent.findLastIndex(({ role }) => role === "user");
  return recent.map((message, index) =>
    index === latest ? { ...message, metadata: { screen: screen ?? message.metadata?.screen } } : { ...message, metadata: undefined });
}

async function send(url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const attempt = async () => {
    const token = await getToken();
    const headers = new Headers(init?.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
  const response = await attempt();
  if (response.status !== 401) return response;
  forgetToken();
  return attempt();
}

/** The server's own words when it has any. */
export function readProblem(error: Error): string {
  try {
    const { error: said } = JSON.parse(error.message) as { error?: unknown };
    if (typeof said === "string") return said;
  } catch {
    // Not from the server
  }
  return /fetch|network|load failed/i.test(error.message) ? "Couldn’t reach the server. Try again." : error.message;
}

/** For when the answer is read out, and "yes, that one" is about something the voice said. */
const describeTalk = (spoken: string) =>
  `\nThey are talking out loud, and your answer is read to them: one or two short sentences, no lists. What they said may be misheard; take the likely meaning.${spoken ? ` The voice said just before: "${spoken.replace(/["<>\n]+/g, " ").slice(-600)}"` : ""}`;

export type Asked = Question & { answer: (isAllowed: boolean) => void };

/** What there is to ask about, read while a question is on its way. The same for all of one request. */
let summary: { run: string; text: Promise<string> } | null = null;
function startSummary(run: string) {
  summary = { run, text: accountBooks.summarize().then(describePurchases, () => "Purchases: ask query_purchases") };
}
const readSummary = async (run?: string) => (summary?.run === run ? summary?.text : undefined);

/** Nothing on the page to watch. */
const QUIET: string[] = ["query_purchases", "calculate", "read_file"] satisfies ToolName[];

/** The conversation, and the driver that carries out what comes back. */
export function useAssistant() {
  const budget = useBudget();
  const view = useDashboardView();
  const latest = useRef({ budget, view });
  useLayoutEffect(() => {
    latest.current = { budget, view };
  });
  const [asked, setAsked] = useState<Asked | null>(null);
  const [working, setWorking] = useState(0);
  /** The page is what matters now, so the chat makes room. */
  const [isFolded, setIsFolded] = useState(false);
  const [isStopped, setIsStopped] = useState(false);
  const stopped = useRef(false);

  /** Only here, until a new conversation or the page is closed. */
  const files = useRef<AttachedFile[]>([]);
  const driver = useRef<Driver | null>(null);
  const getDriver = useCallback((): Driver => {
    driver.current ??= createDriver({
      budget: () => latest.current.budget,
      books: accountBooks,
      past: accountPast,
      files: () => files.current,
      page: () => latest.current.view,
      apply: (change) => flushSync(change),
      isManual: () => readSettings().isManual,
      isStopped: () => stopped.current,
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      ask: (question) =>
        new Promise((resolve) =>
          setAsked({
            ...question,
            answer: (isAllowed) => {
              setAsked(null);
              resolve(isAllowed);
            },
          })),
    });
    return driver.current;
  }, []);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<AssistantMessage>({
        api: "/api/assistant",
        fetch: send as typeof fetch,
        prepareSendMessagesRequest: async ({ messages }) => {
          // The same all through a request, whatever is picked meanwhile
          const { model, effort, run, screen } = messages.findLast(({ role }) => role === "user")?.metadata ?? {};
          const purchases = await readSummary(run);
          return { body: { messages: forgetFiles(trimConversation(messages, purchases ? `${screen}\n${purchases}` : screen)), model, effort } };
        },
      }),
    [],
  );

  // One after the other, in the order they were asked for
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const chat = useChat<AssistantMessage>({
    transport,
    sendAutomaticallyWhen: ({ messages }) => !stopped.current && lastAssistantMessageIsCompleteWithToolCalls({ messages }),
    onToolCall: ({ toolCall }) => {
      if (toolCall.dynamic) return;
      const { toolName, toolCallId, input } = toolCall;
      setWorking((count) => count + 1);
      if (!QUIET.includes(toolName) || JSON.stringify(input).includes('"present"')) setIsFolded(true);
      queue.current = queue.current.then(async () => {
        const output = await getDriver().run(toolName as ToolName, input);
        setWorking((count) => count - 1);
        void chat.addToolOutput({ tool: toolName, toolCallId, output });
      });
    },
  });

  const { messages, status, error, sendMessage, stop, setMessages, clearError } = chat;
  const isAnswering = status === "submitted" || status === "streaming";
  const isGoingOn = !isStopped && !error && lastAssistantMessageIsCompleteWithToolCalls({ messages });
  const isBusy = isAnswering || working > 0 || isGoingOn;

  const { beginRun, endRun } = budget;
  useEffect(() => {
    if (isBusy) return;
    endRun();
    // The outline stays a moment on the last thing that changed
    const timer = window.setTimeout(() => {
      pointAt(null);
      flyHome();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [isBusy, endRun]);

  /** `aloud` when it's talked over instead of typed, with what the voice said meanwhile. */
  const say = (text: string, aloud?: { spoken: string }, attached: ReadFile[] = []) => {
    const said = hideNumbers(text.trim()) || (attached.length > 0 ? `Have a look at ${attached.length === 1 ? "this" : "these"}.` : "");
    if (!said || isBusy) return;
    for (const file of attached) files.current.push({ ...file, ref: `f${files.current.length + 1}` });
    stopped.current = false;
    setIsStopped(false);
    clearError();
    const { model, effort } = readSettings();
    const run = crypto.randomUUID();
    beginRun(run, said.length > 40 ? `${said.slice(0, 39).trimEnd()}…` : said);
    const screen = getDriver().describeScreen() + describeFiles(files.current);
    startSummary(run);
    void sendMessage({ text: said, metadata: { screen: screen + (aloud ? describeTalk(aloud.spoken) : ""), run, model, effort,
      ...(attached.length > 0 && { files: attached.map(({ name, content }) => ({ name, isPicture: content.kind === "pictures" })) }) } });
  };

  const halt = () => {
    stopped.current = true;
    setIsStopped(true);
    asked?.answer(false);
    void stop();
  };

  const startOver = () => {
    halt();
    setIsStopped(false);
    setIsFolded(false);
    setMessages([]);
    files.current = [];
    setBoard(null);
    clearError();
  };

  return {
    messages, isBusy, isWorking: working > 0, asked, say, startOver,
    stop: halt,
    isFolded, unfold: () => setIsFolded(false),
    isStopped,
    problem: error ? readProblem(error) : null,
  };
}

export type AssistantState = ReturnType<typeof useAssistant>;
