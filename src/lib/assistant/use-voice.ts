import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { AssistantState } from "@/lib/assistant/use-assistant";
import { startVoice, type Voice } from "@/lib/assistant/voice";

export interface Talk {
  isReady: boolean;
  /** The latest that was said, and by whom. */
  who: "person" | "voice" | null;
  words: string;
}

const YES = /^\W*(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|please do|remove (it|them)|correct|right)\b/i;
const NO = /^\W*(no|nope|don['’]?t|stop|cancel|never ?mind|leave (it|them))\b/i;

/** Read out, a list of dashes and stars is just noise. */
const toSpeech = (text: string) => text.replace(/\*\*/g, "").replace(/^\s*[-•]\s+/gm, "").replace(/\s*\n+\s*/g, ". ").replace(/\.\./g, ".").trim();

/**
 * Talking out loud with the same assistant as in the chat: the voice passes on what has to
 * be looked up or done, and says what comes back.
 */
export function useVoice(assistant: AssistantState, greeting: string) {
  const { messages, isBusy, asked, say, problem: failure } = assistant;
  const [talk, setTalk] = useState<Talk | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const voice = useRef<Voice | null>(null);
  const starting = useRef(0);
  const waiting = useRef<{ id: string; words: string; spoken: string }[]>([]);
  const running = useRef<string | null>(null);

  const carryOn = useEffectEvent(() => {
    if (!voice.current || isBusy) return;
    if (running.current) {
      const id = running.current;
      running.current = null;
      const said = messages.at(-1)?.role === "assistant"
        ? messages.at(-1)!.parts.map((part) => (part.type === "text" ? part.text : "")).filter(Boolean).at(-1) : "";
      voice.current.tell(failure ?? (toSpeech(said ?? "") || "That’s done."), id);
    }
    const next = waiting.current.shift();
    if (!next) return;
    running.current = next.id;
    say(next.words, { spoken: next.spoken });
  });
  useEffect(() => carryOn(), [isBusy]);

  const readOut = useEffectEvent(() => {
    if (asked) voice.current?.tell(`${asked.title} ${asked.lines.length <= 3 ? asked.lines.join(". ") : ""} Yes or no?`, running.current ?? undefined);
  });
  useEffect(() => readOut(), [asked]);

  const take = useEffectEvent((request: { id: string; words: string; spoken: string }) => {
    if (asked && (YES.test(request.words) || NO.test(request.words))) {
      // Its own question gets the answer; what comes of it is said by the request that asked
      asked.answer(!NO.test(request.words));
      voice.current?.hint("The person’s answer went through.", request.id);
      return;
    }
    waiting.current.push(request);
    if (isBusy) voice.current?.hint("Still busy with the last request. This one comes right after it.", request.id);
    else carryOn();
  });
  // The connection outlives many renders, so it always reaches the latest one
  const takeRef = useRef<(request: { id: string; words: string; spoken: string }) => void>(() => {});
  useEffect(() => {
    takeRef.current = (request) => take(request);
  }, []);

  const start = async () => {
    const turn = ++starting.current;
    setProblem(null);
    setTalk({ isReady: false, who: null, words: "" });
    waiting.current = [];
    running.current = null;
    try {
      const started = await startVoice({
        onReady: () => {
          setTalk((now) => now && { ...now, isReady: true });
          window.setTimeout(() => voice.current?.tell(greeting), 250);
        },
        onRequest: (request) => takeRef.current(request),
        onWords: (who, words) => setTalk((now) => now && { ...now, who, words: words.trim().slice(-160) }),
        onEnd: (why) => {
          voice.current = null;
          setTalk(null);
          if (why) setProblem(why);
        },
      });
      if (turn === starting.current) voice.current = started;
      else started.end();
    } catch (error) {
      setTalk(null);
      setProblem(error instanceof Error ? error.message : "The voice didn’t start. Try again.");
    }
  };

  const end = () => {
    starting.current += 1;
    voice.current?.end();
    voice.current = null;
    setTalk(null);
    setProblem(null);
  };
  useEffect(() => () => {
    starting.current += 1;
    voice.current?.end();
  }, []);

  return { talk, problem, start: () => void start(), end };
}
