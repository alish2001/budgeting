"use client";

import { useId, useState } from "react";
import { AnimatePresence, motion, useAnimationControls, useReducedMotion } from "framer-motion";
import { CornerDownLeft, Plus } from "lucide-react";
import { parseQuickEntry } from "@/lib/money-input";
import { cn, formatMoney } from "@/lib/utils";

interface QuickEntryProps {
  /** Accessible name, e.g. "Add to Needs". */
  label: string;
  placeholder: string;
  onAdd: (label: string, amount: number) => void;
  autoFocus?: boolean;
  /** Take part in arrow-key navigation between rows. */
  isRow?: boolean;
  /** Lines its text up with the names in a section. */
  isInColumns?: boolean;
  /** Shown after the amount. Empty for something that happened once. */
  unit?: string;
  name?: string;
  className?: string;
  "data-tour"?: string;
}

/** One field for a name and an amount: "Groceries 550", Enter, next. */
export function QuickEntry({
  label,
  placeholder,
  onAdd,
  autoFocus,
  isRow,
  isInColumns,
  unit = "/mo",
  name = "quick-entry",
  className,
  "data-tour": tourId,
}: QuickEntryProps) {
  const hintId = useId();
  const [text, setText] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const shake = useAnimationControls();
  const reduceMotion = useReducedMotion();

  const entry = parseQuickEntry(text);
  const isReady = entry.amount !== null && entry.amount > 0;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    if (entry.amount === null || entry.amount <= 0) {
      setHint(
        unit
          ? `Add a monthly amount too, like “${entry.label.slice(0, 24)} 200” or “1200/yr”.`
          : `Add an amount too, like “${entry.label.slice(0, 24)} 20”.`,
      );
      if (!reduceMotion) shake.start({ x: [0, -5, 5, -3, 0], transition: { duration: 0.25 } });
      return;
    }
    onAdd(entry.label, entry.amount);
    setText("");
    setHint(null);
  };

  return (
    <form data-tour={tourId} onSubmit={submit} className={className} noValidate>
      <motion.div
        animate={shake}
        className="group/entry relative flex h-10 items-center rounded-lg transition-colors focus-within:bg-muted hover:bg-muted/60 pointer-coarse:h-12"
      >
        <Plus
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-colors group-focus-within/entry:text-foreground",
            isInColumns ? "ml-[calc(var(--gutter)-1.75rem)] mr-0.5" : "ml-2.5",
          )}
        />
        <input
          name={name}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setHint(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && text) {
              event.stopPropagation();
              setText("");
              setHint(null);
            }
          }}
          data-row={isRow ? "" : undefined}
          aria-label={label}
          aria-describedby={hint ? hintId : undefined}
          aria-invalid={hint !== null}
          placeholder={placeholder}
          autoComplete="off"
          autoCapitalize="sentences"
          enterKeyHint="done"
          autoFocus={autoFocus}
          className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-base outline-none placeholder:text-muted-foreground md:text-sm"
        />
        <AnimatePresence>
          {isReady && (
            <motion.button
              type="submit"
              initial={{ opacity: 0, x: 6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 6 }}
              transition={{ duration: 0.12 }}
              className="mr-1 flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium tabular-nums text-primary-foreground pointer-coarse:h-10"
            >
              <span className="sr-only">Add </span>
              {formatMoney(entry.amount ?? 0)}
              {unit}
              <CornerDownLeft className="size-3" aria-hidden="true" />
            </motion.button>
          )}
        </AnimatePresence>
      </motion.div>
      <p
        id={hintId}
        aria-live="polite"
        className={cn("px-2.5 text-xs text-negative", hint && "pt-1.5")}
      >
        {hint}
      </p>
    </form>
  );
}
