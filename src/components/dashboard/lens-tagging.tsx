"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ClipboardPaste, Copy, CopyCheck, FileUp, Landmark } from "lucide-react";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Button } from "@/components/ui/button";
import { ensureHistory } from "@/lib/account-read";
import { useBudget } from "@/lib/budget-context";
import { ALL, readRange } from "@/lib/date-range";
import { readLens } from "@/lib/lens";
import { LENS_PROMPT } from "@/lib/lens-prompt";
import { describeWithFile } from "@/lib/tagged-file";
import { setRange } from "@/lib/url-state";

/** A year is about 300 KB. */
const MAX_BYTES = 8_000_000;

/** Reading what an AI said about the purchases, from a file dropped anywhere on the page or pasted. */
export function useTaggedFile({ canPaste, onRead }: { canPaste: boolean; onRead: () => void }) {
  const { state, spending, updateSpending } = useBudget();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ state, spending });
  useLayoutEffect(() => {
    latest.current = { state, spending };
  });

  const read = useCallback(
    async (text: string) => {
      const result = readLens(text);
      if ("error" in result) return setError(result.error);
      // The file fills months without purchases, so every month has to be here to tell which those are
      if (!(await ensureHistory().catch(() => false))) return setError("Couldn’t load your purchases. Please try again.");
      const { log, added, leftOut } = describeWithFile(latest.current.state, latest.current.spending, result.lens);
      updateSpending(log, "Added tags to your spending", { announce: true });
      if (added > 0) setRange(readRange(ALL)!);
      setError(null);
      const say = (count: number, what: string) => `${count.toLocaleString("en-US")} ${count === 1 ? "purchase" : "purchases"} ${what}`;
      setMessage(
        [
          added > 0 && say(added, "from the file went into Transactions."),
          leftOut > 0 && say(leftOut, "in the file didn’t match any of yours."),
          result.skipped > 0 && say(result.skipped, "couldn’t be read."),
        ]
          .filter(Boolean)
          .join(" ") || null,
      );
      onRead();
    },
    [updateSpending, onRead],
  );

  const readFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      if (file.size > MAX_BYTES) return setError("That file is too large to be tagged spending.");
      await read(await file.text());
    },
    [read],
  );

  useEffect(() => {
    const isElsewhere = (target: EventTarget | null) =>
      target instanceof HTMLElement && Boolean(target.closest("input, textarea, [role=dialog]"));
    const handlePaste = (event: ClipboardEvent) => {
      if (!canPaste || isElsewhere(event.target)) return;
      const file = event.clipboardData?.files[0];
      const text = event.clipboardData?.getData("text/plain");
      if (file) void readFile(file);
      else if (text?.trim()) void read(text);
    };
    const handleDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    const handleDrop = (event: DragEvent) => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      void readFile(event.dataTransfer.files[0]);
    };
    document.addEventListener("paste", handlePaste);
    document.addEventListener("dragover", handleDragOver);
    document.addEventListener("drop", handleDrop);
    return () => {
      document.removeEventListener("paste", handlePaste);
      document.removeEventListener("dragover", handleDragOver);
      document.removeEventListener("drop", handleDrop);
    };
  }, [canPaste, read, readFile]);

  const clear = useCallback(() => {
    setMessage(null);
    setError(null);
  }, []);
  return { read, readFile, message, error, clear };
}

type TaggedFile = ReturnType<typeof useTaggedFile>;

/** Before there are any purchases. */
export function BringPurchases({ file, onSample }: { file: TaggedFile; onSample: () => void }) {
  const { openBank, openLunchMoney } = useDetailDialogs();
  return (
    <div className="mx-auto max-w-xl py-4 sm:py-10">
      <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">See where your money really goes</h2>
      <p className="mt-3 text-muted-foreground">
        Bring in your purchases, then zoom in, zoom out and regroup as you like.
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Button className="pointer-coarse:h-11" onClick={openLunchMoney}>
          <Landmark /> Import from Lunch Money
        </Button>
        <Button variant="outline" className="pointer-coarse:h-11" onClick={openBank}>
          <FileUp /> Bank CSV file
        </Button>
        <Button variant="ghost" className="pointer-coarse:h-11" onClick={onSample}>
          Try it with made-up spending
        </Button>
      </div>
      <h2 className="mt-12 border-t border-border pt-8 text-lg font-semibold">Or have an AI bring them, described</h2>
      <TaggingSteps error={file.error} onText={file.read} onFile={file.readFile} />
    </div>
  );
}

export function DescribeShops({ file, onBack }: { file: TaggedFile; onBack: () => void }) {
  return (
    <div className="mx-auto max-w-xl py-4 sm:py-10">
      <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Describe your shops with AI</h2>
      <p className="mt-3 text-muted-foreground">
        It describes each shop once, from “Food” down to “Late-night pizza”. Later purchases there
        are described too.
      </p>
      <TaggingSteps error={file.error} onText={file.read} onFile={file.readFile} />
      <Button variant="ghost" className="-ml-4 mt-6 pointer-coarse:h-11" onClick={onBack}>
        Back
      </Button>
    </div>
  );
}

interface TaggingStepsProps {
  error: string | null;
  onText: (text: string) => void;
  onFile: (file: File | undefined) => void;
}

function TaggingSteps({ error, onText, onFile }: TaggingStepsProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const [cannotPaste, setCannotPaste] = useState(false);

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(LENS_PROMPT);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };

  const paste = async () => {
    try {
      onText(await navigator.clipboard.readText());
    } catch {
      setCannotPaste(true);
    }
  };

  return (
    <ol className="mt-6 flex flex-col gap-8">
      <li>
        <h3 className="font-medium">1. Ask Claude to sort your purchases</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Paste these instructions into Claude Code, or any AI that can see your transactions. That
          AI reads them; Oversight doesn’t send anything.
        </p>
        <Button variant="outline" className="mt-3 pointer-coarse:h-11" onClick={copyPrompt}>
          {copied === "yes" ? <CopyCheck /> : <Copy />}
          {copied === "yes" ? "Copied" : "Copy instructions"}
        </Button>
        {copied === "failed" && (
          <textarea
            readOnly
            aria-label="Instructions"
            value={LENS_PROMPT}
            onFocus={(event) => event.currentTarget.select()}
            className="mt-3 h-40 w-full rounded-lg border border-input bg-background p-3 font-mono text-xs"
          />
        )}
      </li>
      <li>
        <h3 className="font-medium">2. Bring back what it made</h3>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="mt-3 flex h-28 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-input px-4 text-sm font-medium outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <FileUp className="size-4" aria-hidden="true" /> Drop the file here, or choose it
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json,text/plain"
          className="hidden"
          aria-label="Tagged spending file"
          onChange={(event) => {
            onFile(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }}
        />
        <div className="mt-2 flex flex-wrap items-center gap-x-2">
          <Button variant="ghost" size="sm" className="-ml-3 text-muted-foreground pointer-coarse:h-11" onClick={paste}>
            <ClipboardPaste /> Paste it instead
          </Button>
          {cannotPaste && <p className="text-xs text-muted-foreground">Press ⌘V or Ctrl+V on this page.</p>}
        </div>
        <p role="alert" className="mt-1 text-sm text-negative empty:hidden">
          {error}
        </p>
      </li>
    </ol>
  );
}
