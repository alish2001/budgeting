"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Square } from "lucide-react";
import { AskCard } from "@/components/assistant/conversation";
import type { AssistantState } from "@/lib/assistant/use-assistant";
import type { Talk } from "@/lib/assistant/use-voice";
import { cn } from "@/lib/utils";

interface TalkingProps {
  assistant: AssistantState;
  talk: Talk;
  /** Which way there's room, seen from the O. */
  isLeftOfO: boolean;
  isAboveO: boolean;
  onEnd: () => void;
}

/** Beside the O while someone is talking with it: what it hears, and what it needs to know. */
export function Talking({ assistant: { asked, isBusy, isWorking }, talk, isLeftOfO, isAboveO, onEnd }: TalkingProps) {
  const reduceMotion = useReducedMotion();
  const state = !talk.isReady ? "Connecting" : asked ? "Is this right?" : isWorking ? "On it" : isBusy ? "Thinking" : talk.who === "voice" ? "Speaking" : "Listening";
  return (
    <>
      <motion.div
        initial={{ opacity: 0, x: reduceMotion ? 0 : isLeftOfO ? 14 : -14 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, transition: { duration: 0.12 } }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className={cn("absolute inset-y-0 my-auto h-fit", isLeftOfO ? "right-full mr-3" : "left-full ml-3")}
      >
        <button
          type="button"
          onClick={onEnd}
          title="Stop listening"
          className="flex min-h-11 max-w-[min(17rem,60vw)] items-center gap-2.5 rounded-full border border-border bg-popover/95 py-1.5 pl-3.5 pr-3 text-left shadow-lg outline-none backdrop-blur-xl focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0">
            <span aria-live="polite" className="block text-xs font-medium">{state}</span>
            {talk.words && <span className="block w-full truncate text-xs text-muted-foreground [direction:rtl]"><bdi>{talk.words}</bdi></span>}
          </span>
          <Square className="size-2.5 shrink-0 fill-current text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">Stop listening</span>
        </button>
      </motion.div>
      {asked && (
        <div className={cn("absolute w-[min(20rem,calc(100vw-1.5rem))] text-sm", isLeftOfO ? "right-0" : "left-0", isAboveO ? "bottom-full mb-3" : "top-full mt-3")}>
          <AskCard asked={asked} />
        </div>
      )}
    </>
  );
}
