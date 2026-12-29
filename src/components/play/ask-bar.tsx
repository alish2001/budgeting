"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, Mic, Square } from "lucide-react";
import { cn } from "@/lib/utils";

interface SpeechResults {
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((event: SpeechResults) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

const getRecognition = () =>
  (window as SpeechWindow).SpeechRecognition ?? (window as SpeechWindow).webkitSpeechRecognition;

const never = () => () => {};

/** One line to type or say something into, with the device's own keyboard. */
export function AskBar({
  label,
  placeholder,
  ideas,
  problem,
  onAsk,
  color,
  size = "small",
}: {
  label: string;
  placeholder: string;
  ideas: string[];
  /** Shown when the last thing asked couldn't be answered. */
  problem?: string | null;
  onAsk: (text: string) => void;
  color: string;
  size?: "small" | "large";
}) {
  const [text, setText] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [micProblem, setMicProblem] = useState<string | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const canListen = useSyncExternalStore(never, () => getRecognition() !== undefined, () => false);

  useEffect(() => () => recognitionRef.current?.abort(), []);

  const ask = (said: string) => {
    if (!said.trim()) return;
    recognitionRef.current?.abort();
    setText("");
    onAsk(said.trim());
  };

  const listen = () => {
    if (isListening) return recognitionRef.current?.stop();
    const Recognizer = getRecognition();
    if (!Recognizer) return;
    const recognition = new Recognizer();
    recognitionRef.current = recognition;
    recognition.lang = "en-CA";
    recognition.interimResults = true;
    recognition.onresult = ({ results }) => {
      const all = Array.from(results);
      const said = all.map((result) => result[0].transcript).join("");
      setText(said);
      if (all.at(-1)?.isFinal) ask(said);
    };
    recognition.onerror = ({ error }) => {
      if (error !== "aborted") {
        setMicProblem(error === "not-allowed" ? "The microphone is turned off for this site." : "Didn’t catch that. Try again, or type it.");
      }
    };
    recognition.onend = () => setIsListening(false);
    setMicProblem(null);
    setIsListening(true);
    recognition.start();
  };

  const isLarge = size === "large";
  const note = isListening
    ? "Listening. Your browser turns it into text, and may send the sound to its maker to do that."
    : (micProblem ?? problem);

  return (
    <div className="w-full">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          ask(text);
        }}
        className={cn(
          "flex items-center gap-1 border bg-card transition-[border-color,box-shadow] duration-200 focus-within:border-[var(--ask)] focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--ask)_16%,transparent)]",
          isLarge ? "rounded-[2rem] py-2 pl-6 pr-2 sm:py-3 sm:pl-8 sm:pr-3" : "rounded-full py-1.5 pl-5 pr-1.5",
        )}
        style={{ "--ask": color } as React.CSSProperties}
      >
        <input
          aria-label={label}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={placeholder}
          enterKeyHint="go"
          autoComplete="off"
          className={cn(
            "h-11 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground",
            isLarge ? "text-lg sm:text-2xl" : "text-base",
          )}
        />
        {canListen && (
          <button
            type="button"
            onClick={listen}
            aria-label={isListening ? "Stop listening" : "Say it"}
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            style={isListening ? { color } : undefined}
          >
            {isListening ? <Square className="size-4 animate-pulse fill-current motion-reduce:animate-none" /> : <Mic className="size-5" />}
          </button>
        )}
        <button
          type="submit"
          aria-label="Ask"
          disabled={!text.trim()}
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-25"
        >
          <ArrowUp className="size-5" />
        </button>
      </form>
      <p role="status" className={cn("px-5 text-sm text-muted-foreground", note && "pt-2")}>
        {note}
      </p>
      <div className={cn("flex", isLarge ? "mt-6 flex-col items-start gap-1 sm:mt-8 beside:mt-3 beside:grid beside:grid-cols-2" : "-mx-5 mt-1 overflow-x-auto px-5 [scrollbar-width:none] sm:mx-0 sm:px-0")}>
        {ideas.map((idea) => (
          <button
            key={idea}
            type="button"
            onClick={() => ask(idea)}
            className={cn(
              "min-h-11 shrink-0 rounded-full text-left text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
              isLarge ? "px-6 text-base sm:px-8 sm:text-lg" : "px-3 text-sm first:pl-5",
            )}
          >
            {idea}
          </button>
        ))}
      </div>
    </div>
  );
}
