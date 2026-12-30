"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowLeftRight, FileUp } from "lucide-react";
import { SHEET_CLASS } from "@/components/dashboard/form-fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { decodeBankFile, readBankCsv, type BankRow } from "@/lib/bank-csv";
import { useBudget } from "@/lib/budget-context";
import { readAccount } from "@/lib/account-read";
import { useOwner } from "@/lib/account";
import { addRows, type Transaction } from "@/lib/spending";
import { openTransactions } from "@/lib/url-state";
import { cn, formatMoney } from "@/lib/utils";

/** iPhones grey out CSV files unless plain text is allowed as well. */
const ACCEPT = ".csv,text/csv,text/comma-separated-values,application/vnd.ms-excel,text/plain";
/** Far more than a bank puts in one file, and small enough to stay quick. */
const MAX_BYTES = 5_000_000;

interface BankDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Bring in a bank's CSV. The file is read here and goes nowhere. */
export function BankDialog({ open, onOpenChange }: BankDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={SHEET_CLASS}>
        <DialogHeader className="text-left">
          <DialogTitle>Import from your bank</DialogTitle>
          <DialogDescription>
            On your bank’s website, download your transactions as CSV. The file is read on this
            device and never uploaded.
          </DialogDescription>
        </DialogHeader>
        <BankForm onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

interface ReadFile {
  name: string;
  rows: BankRow[];
  unreadable: number;
}

function BankForm({ onClose }: { onClose: () => void }) {
  const { state, spending, updateSpending } = useBudget();
  const owner = useOwner();
  const [matches, setMatches] = useState<Transaction[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<ReadFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isDraggedOver, setIsDraggedOver] = useState(false);

  const readFiles = async (list: FileList | null) => {
    const read: ReadFile[] = [];
    const failed: string[] = [];
    for (const file of Array.from(list ?? [])) {
      const result =
        file.size <= MAX_BYTES ? readBankCsv(decodeBankFile(await file.arrayBuffer())) : null;
      if (result) read.push({ name: file.name, ...result });
      else failed.push(file.name);
    }
    if (owner && read.length) {
      // Match only the months the files touch, with padding for posting delays.
      const months = new Set<string>();
      for (const { rows } of read) for (const { date } of rows) {
        for (const days of [-3, 3]) months.add(new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 7));
      }
      const known: Transaction[] = [];
      for (const month of months) {
        const state = await readAccount(month).catch(() => null);
        if (!state || state instanceof Response) {
          setError("Couldn’t check these purchases for duplicates. Try again once connected.");
          return;
        }
        known.push(...state.spending.transactions);
      }
      setMatches(known);
    }
    if (read.length > 0) setFiles(read);
    setError(
      failed.length > 0
        ? `Couldn’t find transactions in ${failed.join(", ")}. Check that it’s the CSV version.`
        : null,
    );
  };

  const flip = (name: string) =>
    setFiles((current) =>
      current.map((file) =>
        file.name === name
          ? { ...file, rows: file.rows.map((row) => ({ ...row, amount: -row.amount })) }
          : file,
      ),
    );

  const result = useMemo(
    () => {
      const all = new Map([...matches, ...spending.transactions].map(row => [row.id, row]));
      const result = addRows({ ...spending, transactions: [...all.values()] }, state, files.flatMap(file => file.rows));
      result.log.transactions = [...spending.transactions, ...result.added];
      return result;
    },
    [spending, state, files, matches],
  );
  const { added, duplicates } = result;

  const submit = () => {
    const count = added.length;
    updateSpending(result.log, `Imported ${count} ${count === 1 ? "transaction" : "transactions"}`, {
      announce: true,
    });
    openTransactions(
      added.reduce((latest, { date }) => (date > latest ? date : latest), "").slice(0, 7),
    );
    onClose();
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setIsDraggedOver(true);
        }}
        onDragLeave={() => setIsDraggedOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setIsDraggedOver(false);
          void readFiles(event.dataTransfer.files);
        }}
        className={cn(
          "flex items-center justify-center gap-2 rounded-xl border border-dashed border-input px-4 text-sm font-medium outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring",
          files.length > 0 ? "h-12" : "h-28",
          isDraggedOver && "border-foreground bg-muted",
        )}
      >
        <FileUp className="size-4" aria-hidden="true" />
        {files.length > 0 ? "Choose other files" : "Choose CSV files"}
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        aria-label="Bank CSV files"
        onChange={async (event) => {
          const input = event.currentTarget;
          await readFiles(input.files);
          input.value = "";
        }}
      />
      <p role="alert" className="text-sm text-negative empty:hidden">
        {error}
      </p>

      {files.map((file) => (
        <FilePreview key={file.name} file={file} onFlip={() => flip(file.name)} />
      ))}

      {files.length > 0 && (
        <div className="flex items-center justify-between gap-4">
          <p className="text-xs text-muted-foreground">
            {duplicates > 0 && `${duplicates} already here, so left out.`}
          </p>
          <Button onClick={submit} disabled={added.length === 0} className="pointer-coarse:h-11">
            {added.length === 0 ? "Nothing new" : `Import ${added.length}`}
          </Button>
        </div>
      )}
    </div>
  );
}

const PREVIEW_ROWS = 3;

function FilePreview({ file, onFlip }: { file: ReadFile; onFlip: () => void }) {
  const total = (sign: 1 | -1) =>
    file.rows.reduce((sum, { amount }) => sum + Math.max(0, amount * sign), 0);
  // The largest are the ones people recognise.
  const largest = [...file.rows]
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, PREVIEW_ROWS);

  return (
    <div className="rounded-xl bg-muted p-4 text-sm">
      <p className="truncate text-xs text-muted-foreground">{file.name}</p>
      <div className="mt-2 flex items-end justify-between gap-4">
        <dl className="flex gap-6 tabular-nums">
          <div>
            <dt className="text-xs text-muted-foreground">Money out</dt>
            <dd className="text-lg font-semibold tracking-tight">{formatMoney(total(1))}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Money in</dt>
            <dd className="text-lg font-semibold tracking-tight">{formatMoney(total(-1))}</dd>
          </div>
        </dl>
        <Button variant="ghost" size="sm" className="-mr-2 pointer-coarse:h-11" onClick={onFlip}>
          <ArrowLeftRight /> Swap
        </Button>
      </div>
      <ul className="mt-3 divide-y divide-border border-t border-border">
        {largest.map((row, index) => (
          <li key={index} className="flex h-9 items-center justify-between gap-4">
            <span className="min-w-0 truncate">{row.label}</span>
            <span className={cn("shrink-0 tabular-nums", row.amount < 0 && "text-positive")}>
              {row.amount < 0 ? `+${formatMoney(-row.amount)}` : formatMoney(row.amount)}
            </span>
          </li>
        ))}
      </ul>
      {file.unreadable > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          {file.unreadable} {file.unreadable === 1 ? "line" : "lines"} couldn’t be read.
        </p>
      )}
    </div>
  );
}
