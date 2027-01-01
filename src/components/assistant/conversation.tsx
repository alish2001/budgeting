"use client";

import { useLayoutEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Minus, Undo2, X } from "lucide-react";
import { SentFiles } from "@/components/assistant/attachments";
import { AnswerPicture } from "@/components/assistant/answer";
import { toBlocks, type Step } from "@/components/assistant/steps";
import { Words } from "@/components/assistant/words";
import { Button } from "@/components/ui/button";
import type { AssistantState } from "@/lib/assistant/use-assistant";
import { useBudget } from "@/lib/budget-context";
import { cn } from "@/lib/utils";

const RISE = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
} as const;

function StepLine({ label, state }: Step) {
  const Icon = state === "done" ? Check : state === "failed" ? X : Minus;
  return (
    <motion.li {...RISE} className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
      <span className="flex size-4 shrink-0 items-center justify-center">
        {state === "doing" ? (
          <span className="size-2 animate-pulse rounded-full bg-(--assistant)" />
        ) : (
          <Icon className={cn("size-3.5", state === "done" && "text-(--assistant)")} aria-hidden="true" />
        )}
      </span>
      <span className="min-w-0 truncate">{label}{state === "doing" && "…"}</span>
    </motion.li>
  );
}

export function AskCard({ asked }: { asked: NonNullable<AssistantState["asked"]> }) {
  return (
    <motion.div {...RISE} role="group" aria-label={asked.title} className="rounded-xl border border-border bg-background p-3">
      <p className="font-medium">{asked.title}</p>
      <ul className="mt-1.5 max-h-60 space-y-0.5 overflow-y-auto text-[0.8125rem] text-muted-foreground">
        {asked.lines.map((line, index) => <li key={index} className="break-words">{line}</li>)}
      </ul>
      <div className="mt-3 flex gap-2">
        <Button size="sm" className="h-9 flex-1 pointer-coarse:h-11" onClick={() => asked.answer(true)}>{asked.yes}</Button>
        <Button size="sm" variant="outline" className="h-9 flex-1 pointer-coarse:h-11" onClick={() => asked.answer(false)}>No</Button>
      </div>
    </motion.div>
  );
}

interface ConversationProps {
  assistant: AssistantState;
  ideas: string[];
  /** Just the latest, so the page can be seen. */
  isBrief: boolean;
}

export function Conversation({ assistant, ideas, isBrief }: ConversationProps) {
  const { messages, isBusy, isStopped, asked, problem, say } = assistant;
  const { lastRunId, undo } = useBudget();
  const scrollRef = useRef<HTMLDivElement>(null);
  const isAtEnd = useRef(true);
  const shown = isBrief ? messages.slice(-1).filter(({ role }) => role === "assistant") : messages;

  // Follows along, unless someone scrolled back to read
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (box && (isAtEnd.current || isBrief)) box.scrollTop = box.scrollHeight;
  });

  const latestAsk = messages.findLast(({ role }) => role === "user");
  const canUndo = !isBusy && lastRunId !== null && latestAsk?.metadata?.run === lastRunId;
  const isWaiting = isBusy && !asked && messages.at(-1)?.role === "user";

  return (
    <div
      ref={scrollRef}
      onScroll={({ currentTarget: box }) => {
        isAtEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
      }}
      className={cn("min-h-0 overflow-y-auto overscroll-contain px-4", isBrief ? "flex-initial" : "flex-1")}
    >
      <div role="log" aria-label="Conversation" className={cn("mx-auto flex max-w-2xl flex-col gap-4 text-sm leading-relaxed", isBrief ? "py-2" : "min-h-full py-3")}>
        {messages.length === 0 && (
          <div className="mt-auto">
            <p className="text-lg font-medium tracking-tight">What should we look at?</p>
            <ul className="-mx-2 mt-2">
              {ideas.map((idea, index) => (
                <motion.li key={idea} {...RISE} transition={{ ...RISE.transition, delay: 0.05 * index }}>
                  <button
                    type="button"
                    onClick={() => say(idea)}
                    className="min-h-10 w-full rounded-lg px-2 py-2 text-left text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
                  >
                    {idea}
                  </button>
                </motion.li>
              ))}
            </ul>
          </div>
        )}
        {shown.map((message, index) => {
          const isLast = index === shown.length - 1;
          if (message.role === "user") {
            return (
              <motion.div key={message.id} {...RISE} className="flex flex-col gap-1.5">
                {message.metadata?.files && <SentFiles files={message.metadata.files} />}
                <p className="ml-auto max-h-72 max-w-[85%] overflow-y-auto whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-muted px-3.5 py-2">
                  {message.parts.map((part) => (part.type === "text" ? part.text : "")).join("")}
                </p>
              </motion.div>
            );
          }
          const blocks = toBlocks(message, isLast && isBusy);
          return (
            <div key={message.id} className="flex flex-col gap-2 break-words">
              {(isBrief ? blocks.filter(({ kind }) => kind !== "answer").slice(-2) : blocks).map((block) =>
                block.kind === "words" ? <Words key={block.id} text={block.text} /> : block.kind === "answer" ? (
                  <motion.div key={block.id} {...RISE} className="my-1"><AnswerPicture answer={block.answer} /></motion.div>
                ) : (
                  <ul key={block.id} className="space-y-1">
                    {(isBrief ? block.steps.slice(-1) : block.steps).map((step) => <StepLine key={step.id} {...step} />)}
                  </ul>
                ))}
            </div>
          );
        })}
        {isWaiting && <p className="flex items-center gap-2 text-muted-foreground"><span className="size-2 animate-pulse rounded-full bg-(--assistant)" /> Thinking…</p>}
        <AnimatePresence>{asked && <AskCard key={asked.title} asked={asked} />}</AnimatePresence>
        {problem && <p role="alert" className="text-negative">{problem}</p>}
        {isStopped && !problem && <p className="text-muted-foreground">Stopped.</p>}
        {canUndo && (
          <motion.div {...RISE}>
            <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={undo}>
              <Undo2 /> Undo all of it
            </Button>
          </motion.div>
        )}
      </div>
    </div>
  );
}
