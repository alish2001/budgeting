"use client";

import { useMemo, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useBudget } from "@/lib/budget-context";
import { decodeBudget, getBudgetPreview } from "@/lib/budget-serialization";
import { formatMoney } from "@/lib/utils";

interface ImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ImportDialog({ open, onOpenChange }: ImportDialogProps) {
  const { importBudget, restoreBackup } = useBudget();
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);

  const decoded = useMemo(() => (text.trim() ? decodeBudget(text) : null), [text]);
  const preview = decoded ? getBudgetPreview(decoded) : null;
  const error =
    fileError ??
    (text.trim() && !decoded
      ? "That isn’t a complete link or code. Copy it again and paste the whole thing."
      : null);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setText("");
      setFileError(null);
    }
    onOpenChange(next);
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (restoreBackup(await file.text())) handleOpenChange(false);
    else setFileError("That file isn’t an Oversight backup.");
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import a plan</DialogTitle>
          <DialogDescription>
            It replaces what’s on screen. You can undo it straight after.
          </DialogDescription>
        </DialogHeader>
        <form
          id="import-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!decoded) return;
            importBudget(decoded);
            handleOpenChange(false);
          }}
          className="space-y-3"
        >
          <Label htmlFor="import-text">Share link or code</Label>
          <textarea
            id="import-text"
            name="import-text"
            rows={3}
            value={text}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error !== null}
            aria-describedby="import-error"
            placeholder="https://oversight.finance/#budget=…"
            onChange={(event) => {
              setText(event.target.value);
              setFileError(null);
            }}
            className="w-full resize-none break-all rounded-md border border-input bg-background p-3 font-mono text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 aria-invalid:border-negative md:text-xs"
          />
          <p id="import-error" aria-live="polite" className="text-sm text-negative empty:hidden">
            {error}
          </p>
          {preview && (
            <dl className="divide-y divide-border rounded-xl border border-border px-4 text-sm tabular-nums">
              <div className="flex justify-between gap-4 py-2.5 font-medium">
                <dt>Income</dt>
                <dd>{formatMoney(preview.totalIncome)}</dd>
              </div>
              {preview.categories.map((category, index) => (
                <div key={index} className="flex justify-between gap-4 py-2.5">
                  <dt className="min-w-0 truncate">
                    {category.name}{" "}
                    <span className="text-muted-foreground">
                      {category.itemCount} {category.itemCount === 1 ? "item" : "items"}
                    </span>
                  </dt>
                  <dd>{formatMoney(category.total)}</dd>
                </div>
              ))}
            </dl>
          )}
        </form>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          aria-label="Backup file"
          onChange={(event) => {
            void handleFile(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <DialogFooter className="sm:justify-between">
          <Button type="button" variant="ghost" onClick={() => fileRef.current?.click()}>
            <FileUp /> Restore a backup file…
          </Button>
          <Button type="submit" form="import-form" disabled={!decoded}>
            Import plan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
