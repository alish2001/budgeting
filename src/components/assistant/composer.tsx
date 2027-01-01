"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, AudioLines, Check, ChevronDown, Mic, Paperclip, Square } from "lucide-react";
import { WaitingFiles, type Attachments } from "@/components/assistant/attachments";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { changeSettings, useAssistantSettings } from "@/lib/assistant/settings";
import { useDictation } from "@/lib/assistant/use-dictation";
import { ACCEPTED } from "@/lib/assistant/files";
import type { AssistantState } from "@/lib/assistant/use-assistant";
import { cn } from "@/lib/utils";

const TALL = 140;
/** Nobody types this much: it's a statement or a report. */
const LONG = 1_500;
const PILL =
  "flex h-8 items-center gap-1 rounded-full px-2.5 text-xs text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11";

function Choice({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: { id: string; name: string; hint?: string }[];
  onChange: (id: string) => void;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger className={PILL} aria-label={`${label}: ${options.find(({ id }) => id === value)?.name}`}>
        <span className="truncate">{options.find(({ id }) => id === value)?.name}</span>
        <ChevronDown className="size-3" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="z-[90] max-w-72">
        {options.map(({ id, name, hint }) => (
          <DropdownMenuItem key={id} onSelect={() => onChange(id)} className="gap-3 pointer-coarse:min-h-11">
            <span className="min-w-0 flex-1">
              <span className="block">{name}</span>
              {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
            </span>
            <Check className={cn("size-4", id !== value && "invisible")} aria-hidden="true" />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const EFFORT_NAMES: Record<string, string> = { none: "Off", low: "Low", medium: "Medium", high: "High", xhigh: "Max" };

/** Which AI answers, and how hard it thinks first. */
function ModelChoice({ models }: { models: ModelOption[] }) {
  const { model, effort = "low" } = useAssistantSettings();
  const used = models.find(({ id }) => id === model) ?? models[0];
  const level = used.efforts.includes(effort) ? effort : "low";
  const shortName = used.name.replace(/^Claude /, "");
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger className={cn(PILL, "min-w-0")} aria-label={`Model: ${used.name}, thinking ${EFFORT_NAMES[level]}`}>
        <span className="truncate">{shortName}{level !== "low" && ` · ${EFFORT_NAMES[level]}`}</span>
        <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="z-[90] max-h-[min(30rem,70dvh)] w-72 overflow-y-auto">
        {models.map(({ id, name, hint }) => (
          <DropdownMenuItem key={id} onSelect={() => changeSettings({ model: id })} className="gap-3 pointer-coarse:min-h-11">
            <span className="min-w-0 flex-1">
              <span className="block">{name}</span>
              {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
            </span>
            <Check className={cn("size-4", id !== used.id && "invisible")} aria-hidden="true" />
          </DropdownMenuItem>
        ))}
        {used.efforts.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <p className="px-2 pb-1 pt-1.5 text-xs text-muted-foreground" id="assistant-effort">Thinks before it acts. More is slower and costs more.</p>
            <div role="group" aria-labelledby="assistant-effort" className="flex gap-0.5 px-1 pb-1">
              {used.efforts.map((id) => (
                <DropdownMenuItem
                  key={id}
                  role="menuitemradio"
                  aria-checked={id === level}
                  onSelect={(event) => {
                    event.preventDefault();
                    changeSettings({ effort: id });
                  }}
                  className={cn("flex-1 justify-center px-1 text-xs pointer-coarse:min-h-11", id === level && "bg-foreground text-background focus:bg-foreground focus:text-background")}
                >
                  {EFFORT_NAMES[id]}
                </DropdownMenuItem>
              ))}
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const PERMISSIONS = [
  { id: "auto", name: "Auto", hint: "Makes changes right away. Only deleting asks first." },
  { id: "manual", name: "Manual", hint: "Asks you before every change." },
];

export interface ModelOption {
  id: string;
  name: string;
  hint?: string;
  efforts: string[];
}

interface ComposerProps {
  assistant: AssistantState;
  attachments: Attachments;
  models: ModelOption[];
  isFocused: boolean;
  isBrief: boolean;
  onListening: (isListening: boolean) => void;
  /** Speech into the field. */
  canHear: boolean;
  /** Starts talking out loud instead. */
  onTalk?: () => void;
}

export function Composer({ assistant: { say, stop, isBusy }, attachments, models, isFocused, isBrief, onListening, canHear, onTalk }: ComposerProps) {
  const [text, setText] = useState("");
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const { isManual } = useAssistantSettings();
  const { ready, isReading } = attachments;
  const canSend = (text.trim() !== "" || ready.length > 0) && !isReading;

  const write = useCallback((said: string) => {
    setText((typed) => (typed.trim() ? `${typed.trimEnd()} ${said}` : said));
    fieldRef.current?.focus({ preventScroll: true });
  }, []);
  const dictation = useDictation(write);
  const isHearing = dictation.state === "listening";
  useEffect(() => onListening(isHearing), [isHearing, onListening]);

  useEffect(() => {
    if (isFocused) fieldRef.current?.focus({ preventScroll: true });
  }, [isFocused]);

  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(TALL, field.scrollHeight)}px`;
  }, [text]);

  const submit = () => {
    if (!canSend || isBusy) return;
    say(text, undefined, ready);
    setText("");
    attachments.clear();
    onListening(false);
  };

  return (
    <form
      className="mx-auto w-full max-w-2xl shrink-0 px-3 pb-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {dictation.problem && <p role="alert" className="px-1 pb-2 text-xs text-negative">{dictation.problem}</p>}
      <WaitingFiles attachments={attachments} />
      {text.length > LONG && (
        <p role="status" className="px-1 pb-2 text-xs text-muted-foreground">
          This goes to the AI model you picked, and again with each question until you start a new conversation. ID, card and account numbers are hidden first where they can be recognized. Names and addresses aren’t.
        </p>
      )}
      <div className={cn(isBrief && "flex items-end", "rounded-2xl border border-input bg-background transition-shadow focus-within:ring-2 focus-within:ring-ring/60")}>
        <textarea
          ref={fieldRef}
          rows={1}
          name="assistant"
          aria-label="Ask the assistant"
          placeholder={isHearing ? "Listening… press Enter when you’re done" : dictation.state === "writing" ? "Writing it down…" : isBrief ? "What next?" : "Ask, or tell me what to change…"}
          value={text}
          maxLength={60_000}
          enterKeyHint="send"
          onChange={(event) => {
            setText(event.target.value);
            onListening(event.target.value !== "");
          }}
          onPaste={(event) => {
            // Copied from a spreadsheet or a page, there is a picture of the text as well
            if (event.clipboardData.files.length === 0 || event.clipboardData.types.includes("text/plain")) return;
            event.preventDefault();
            attachments.add([...event.clipboardData.files]);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (isHearing) dictation.finish();
            else submit();
          }}
          className="block w-full resize-none bg-transparent px-3.5 py-3 text-base leading-snug outline-none placeholder:text-muted-foreground md:text-sm"
        />
        <div className="flex items-center gap-0.5 p-1.5">
          <button
            type="button"
            aria-label="Attach files"
            title="Attach a CSV, PDF or photo"
            onClick={() => pickerRef.current?.click()}
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
          >
            <Paperclip className="size-4" />
          </button>
          <input
            ref={pickerRef}
            type="file"
            multiple
            accept={ACCEPTED}
            className="hidden"
            aria-label="Files for the assistant"
            onChange={({ currentTarget: input }) => {
              attachments.add([...(input.files ?? [])]);
              input.value = "";
              fieldRef.current?.focus({ preventScroll: true });
            }}
          />
          {!isBrief && <Choice
            label="Changes"
            value={isManual ? "manual" : "auto"}
            options={PERMISSIONS}
            onChange={(id) => changeSettings({ isManual: id === "manual" })}
          />}
          {!isBrief && models.length > 0 && <ModelChoice models={models} />}
          <span className="flex-1" />
          {canHear && !isBusy && (
            <button
              type="button"
              aria-label={isHearing ? "Done talking" : "Say it instead of typing"}
              title={isHearing ? "Done talking" : "Say it instead of typing"}
              disabled={dictation.state === "writing"}
              onClick={isHearing ? dictation.finish : dictation.start}
              className={cn(
                "flex size-8 items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:animate-pulse pointer-coarse:size-11",
                isHearing ? "bg-(--assistant) text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {isHearing ? <Check className="size-4" /> : <Mic className="size-4" />}
            </button>
          )}
          {!isBusy && onTalk && !text.trim() && attachments.items.length === 0 && !isHearing ? (
            <button type="button" onClick={onTalk} aria-label="Talk out loud" title="Talk out loud" className="flex size-8 items-center justify-center rounded-full bg-(--assistant) text-white outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 pointer-coarse:size-11">
              <AudioLines className="size-4" />
            </button>
          ) : isBusy ? (
            <button type="button" onClick={stop} aria-label="Stop" className="flex size-8 items-center justify-center rounded-full bg-foreground text-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 pointer-coarse:size-11">
              <Square className="size-3 fill-current" />
            </button>
          ) : (
            <button type="submit" disabled={!canSend} aria-label="Send" className="flex size-8 items-center justify-center rounded-full bg-(--assistant) text-white outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-35 pointer-coarse:size-11">
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
