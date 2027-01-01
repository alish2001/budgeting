"use client";

import { useCallback, useRef, useState } from "react";
import { FileText, Image as ImageIcon, X } from "lucide-react";
import { describeContent, FileProblem, MOST_FILES, readFile, type ReadFile } from "@/lib/assistant/files";
import { cn } from "@/lib/utils";

interface Attachment {
  id: string;
  name: string;
  isPicture: boolean;
  /** Once it's read. */
  file?: ReadFile;
  problem?: string;
}

/** Files waiting to go with the next message. They're read right away, on this device. */
export function useAttachments() {
  const [items, setItems] = useState<Attachment[]>([]);
  const count = useRef(0);

  const add = useCallback((list: Iterable<File> | null) => {
    for (const source of list ?? []) {
      const id = crypto.randomUUID();
      const isFull = count.current >= MOST_FILES;
      if (!isFull) count.current += 1;
      setItems((current) => [...current, { id, name: source.name, isPicture: source.type.startsWith("image/"), ...(isFull && { problem: `${MOST_FILES} files at once is the most.` }) }]);
      if (isFull) continue;
      const finish = (result: Partial<Attachment>) => {
        if (result.problem) count.current -= 1;
        setItems((current) => current.map((item) => (item.id === id ? { ...item, ...result } : item)));
      };
      readFile(source).then(
        (file) => finish({ file, isPicture: file.content.kind === "pictures" }),
        (error) => {
          if (!(error instanceof FileProblem)) console.error("File:", error instanceof Error ? error.name : "failed");
          finish({ problem: error instanceof FileProblem ? error.message : "This file can’t be read." });
        },
      );
    }
  }, []);

  const remove = (id: string) => {
    const item = items.find((other) => other.id === id);
    if (item && !item.problem) count.current -= 1;
    setItems((current) => current.filter((other) => other.id !== id));
  };
  const clear = () => {
    count.current = 0;
    setItems([]);
  };
  const ready = items.flatMap(({ file }) => file ?? []);
  return { items, ready, isReading: items.some(({ file, problem }) => !file && !problem), add, remove, clear };
}

export type Attachments = ReturnType<typeof useAttachments>;

/** Above the field, before they're sent. */
export function WaitingFiles({ attachments: { items, ready, remove } }: { attachments: Attachments }) {
  if (items.length === 0) return null;
  const hasPicture = ready.some(({ content }) => content.kind === "pictures");
  const hasText = ready.some(({ content }) => content.kind !== "pictures");
  return (
    <div className="flex max-h-[min(13.5rem,22dvh)] min-h-28 flex-col pb-2">
      <ul aria-label="Attached files" className="flex min-h-12 flex-col gap-1 overflow-y-auto">
        {[...items].sort((a, b) => Number(!a.problem) - Number(!b.problem)).map(({ id, name, isPicture, file, problem }) => {
          const Icon = isPicture ? ImageIcon : FileText;
          return (
            <li key={id} className="flex shrink-0 items-center gap-2.5 rounded-xl bg-muted py-1 pl-3 pr-1 text-[0.8125rem]">
              <Icon className={cn("size-4 shrink-0 text-muted-foreground", !file && !problem && "animate-pulse")} aria-hidden="true" />
              <div className="min-w-0 flex-1 leading-snug">
                <p className="truncate">{name}</p>
                <p role={problem ? "alert" : "status"} className={cn("text-xs", problem ? "text-negative" : "text-muted-foreground")}>
                  {problem ?? (file ? describeContent(file.content) : "Reading…")}
                </p>
              </div>
              <button
                type="button"
                aria-label={`Remove ${name}`}
                onClick={() => remove(id)}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
              >
                <X className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
      {(hasPicture || hasText) && (
        <p className="shrink-0 px-1 pt-2 text-xs text-muted-foreground">
          {hasText && "The AI gets only what it needs, with ID, card and account numbers hidden where they can be recognized. Names and addresses aren’t. "}
          {hasPicture && "Pictures go as they are, so cover any numbers you don’t want to send. "}
          Oversight doesn’t keep files.
        </p>
      )}
    </div>
  );
}

/** With the message they went with. */
export function SentFiles({ files }: { files: { name: string; isPicture: boolean }[] }) {
  return (
    <ul aria-label="Attached files" className="ml-auto flex max-w-[85%] flex-wrap justify-end gap-1">
      {files.map(({ name, isPicture }, index) => {
        const Icon = isPicture ? ImageIcon : FileText;
        return (
          <li key={index} className="flex min-w-0 items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground">
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{name}</span>
          </li>
        );
      })}
    </ul>
  );
}
