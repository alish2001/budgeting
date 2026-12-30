"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, ChevronDown, Square } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { changeSettings, useAssistantSettings } from "@/lib/assistant/settings";
import type { AssistantState } from "@/lib/assistant/use-assistant";
import { cn } from "@/lib/utils";

const TALL = 140;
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

const PERMISSIONS = [
  { id: "auto", name: "Auto", hint: "Makes changes right away. Only deleting asks first." },
  { id: "manual", name: "Manual", hint: "Asks you before every change." },
];

interface ComposerProps {
  assistant: AssistantState;
  models: { id: string; name: string }[];
  isFocused: boolean;
  isBrief: boolean;
  onListening: (isListening: boolean) => void;
}

export function Composer({ assistant: { say, stop, isBusy }, models, isFocused, isBrief, onListening }: ComposerProps) {
  const [text, setText] = useState("");
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const { isManual, model } = useAssistantSettings();
  const usedModel = models.find(({ id }) => id === model) ?? models[0];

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
    if (!text.trim() || isBusy) return;
    say(text);
    setText("");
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
      <div className={cn(isBrief && "flex items-end", "rounded-2xl border border-input bg-background transition-shadow focus-within:ring-2 focus-within:ring-ring/60")}>
        <textarea
          ref={fieldRef}
          rows={1}
          name="assistant"
          aria-label="Ask the assistant"
          placeholder="Ask, or tell me what to change…"
          value={text}
          maxLength={8_000}
          enterKeyHint="send"
          onChange={(event) => {
            setText(event.target.value);
            onListening(event.target.value !== "");
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            submit();
          }}
          className="block w-full resize-none bg-transparent px-3.5 py-3 text-base leading-snug outline-none placeholder:text-muted-foreground md:text-sm"
        />
        <div className="flex items-center gap-0.5 p-1.5">
          {!isBrief && <Choice
            label="Changes"
            value={isManual ? "manual" : "auto"}
            options={PERMISSIONS}
            onChange={(id) => changeSettings({ isManual: id === "manual" })}
          />}
          {!isBrief && usedModel && models.length > 1 && (
            <Choice label="Model" value={usedModel.id} options={models} onChange={(id) => changeSettings({ model: id })} />
          )}
          <span className="flex-1" />
          {isBusy ? (
            <button type="button" onClick={stop} aria-label="Stop" className="flex size-8 items-center justify-center rounded-full bg-foreground text-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 pointer-coarse:size-11">
              <Square className="size-3 fill-current" />
            </button>
          ) : (
            <button type="submit" disabled={!text.trim()} aria-label="Send" className="flex size-8 items-center justify-center rounded-full bg-(--assistant) text-white outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-35 pointer-coarse:size-11">
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
