"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import NumberFlow from "@number-flow/react";
import { Check, ExternalLink, LoaderCircle } from "lucide-react";
import { SelectField, SHEET_CLASS, TextField } from "@/components/dashboard/form-fields";
import { Money } from "@/components/dashboard/money";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  applyImport,
  getImportBase,
  isInPlan,
  type ImportedAccount,
  type ImportedData,
} from "@/lib/account-import";
import { ASSET_KINDS, getUnlisted } from "@/lib/assets";
import { localToday } from "@/lib/bank-csv";
import { useBudget } from "@/lib/budget-context";
import {
  LunchMoneyError,
  readLunchMoney,
  type LunchMoneyFailure,
  type LunchMoneyProgress,
} from "@/lib/lunch-money";
import { openTransactions, setDashboardView } from "@/lib/url-state";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";

const KEYS_PAGE = "https://my.lunchmoney.app/developers";

const PERIODS = [
  { months: 3, label: "Last 3 months" },
  { months: 12, label: "Last 12 months" },
  { months: 36, label: "Last 3 years" },
];

const FAILURES: Record<LunchMoneyFailure, string> = {
  key: "Lunch Money didn’t accept that key. Copy it again, or make a new one.",
  unreachable: "Couldn’t reach Lunch Money. Check your connection, then try again.",
  busy: "Lunch Money is limiting requests right now. Try again in a minute.",
  failed: "Lunch Money sent something unexpected, so nothing was imported. Try again in a bit.",
};

type Stage =
  | { name: "key"; error?: string }
  | { name: "reading"; progress: LunchMoneyProgress }
  | { name: "review"; data: ImportedData };

interface LunchMoneyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Bring in accounts and purchases from Lunch Money, straight from its API. */
export function LunchMoneyDialog({ open, onOpenChange }: LunchMoneyDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={SHEET_CLASS}>
        {/* Unmounts when closed, which stops a running import and forgets the key. */}
        <LunchMoneyImport onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function monthsAgo(months: number): string {
  const today = new Date();
  // From the 1st, so the oldest month is a whole one.
  return localToday(new Date(today.getFullYear(), today.getMonth() - months, 1));
}

function formatDay(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(
    new Date(year, month - 1, day),
  );
}

function LunchMoneyImport({ onClose }: { onClose: () => void }) {
  const [stage, setStage] = useState<Stage>({ name: "key" });
  const [key, setKey] = useState("");
  const [months, setMonths] = useState(12);
  const running = useRef<AbortController | null>(null);

  useEffect(() => () => running.current?.abort(), []);

  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = key.trim();
    if (!trimmed) return setStage({ name: "key", error: "Paste your key first." });
    // Anything outside plain ASCII can't go in a request header, and no key has it.
    if (!/^[\x21-\x7e]+$/.test(trimmed)) return setStage({ name: "key", error: FAILURES.key });

    const controller = new AbortController();
    running.current = controller;
    setStage({ name: "reading", progress: { transactions: 0, isDone: false } });
    try {
      const data = await readLunchMoney({
        key: trimmed,
        since: monthsAgo(months),
        until: localToday(),
        signal: controller.signal,
        onProgress: (progress) => {
          if (!controller.signal.aborted) setStage({ name: "reading", progress });
        },
      });
      setKey("");
      setStage({ name: "review", data });
    } catch (error) {
      if (controller.signal.aborted) return;
      const reason = error instanceof LunchMoneyError ? error.reason : "failed";
      setStage({ name: "key", error: FAILURES[reason] });
    }
  };

  return (
    <>
      <DialogHeader className="text-left">
        <DialogTitle>Import from Lunch Money</DialogTitle>
        <DialogDescription className="group-data-[keyboard=open]/dialog:sr-only">
          {stage.name === "key" && "Your balances become assets and debts, and your transactions come along."}
          {stage.name === "reading" && "Reading only. Nothing changes in Lunch Money."}
          {stage.name === "review" && "Untick anything you’d rather leave out."}
        </DialogDescription>
      </DialogHeader>
      {stage.name === "key" && (
        <form onSubmit={start} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <TextField
            label="API key"
            type="password"
            name="lunch-money-key"
            value={key}
            onChange={setKey}
            placeholder="Paste it here…"
            spellCheck={false}
            autoCapitalize="none"
            autoFocus
            aria-invalid={stage.error !== undefined}
            aria-describedby="lunch-money-error"
          />
          <p id="lunch-money-error" role="alert" className="-mt-2 text-sm text-negative empty:hidden">
            {stage.error}
          </p>
          <SelectField
            label="Transactions from"
            value={months}
            onChange={(value) => setMonths(Number(value))}
          >
            {PERIODS.map((period) => (
              <option key={period.months} value={period.months}>
                {period.label}
              </option>
            ))}
          </SelectField>
          <p className="text-xs text-muted-foreground">
            The key goes from this browser straight to Lunch Money and isn’t saved, so you’ll paste
            it again next time.
          </p>
          <div className="flex items-center justify-between gap-2">
            <Button asChild variant="ghost" className="-ml-3 text-muted-foreground pointer-coarse:h-11">
              <a href={KEYS_PAGE} target="_blank" rel="noopener noreferrer">
                Get a key <ExternalLink />
              </a>
            </Button>
            <Button type="submit" className="pointer-coarse:h-11">
              Connect
            </Button>
          </div>
        </form>
      )}
      {stage.name === "reading" && <Reading progress={stage.progress} onCancel={onClose} />}
      {stage.name === "review" && <Review data={stage.data} onClose={onClose} />}
    </>
  );
}

function Reading({ progress, onCancel }: { progress: LunchMoneyProgress; onCancel: () => void }) {
  const { accounts, categories, transactions, oldest, isDone } = progress;
  const steps = [
    { label: "Accounts", count: accounts, isDone: accounts !== undefined },
    { label: "Categories", count: categories, isDone: categories !== undefined },
    { label: "Transactions", count: transactions || undefined, isDone },
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="py-2">
        <p className="text-sm text-muted-foreground">Transactions read</p>
        <NumberFlow
          value={transactions}
          locales="en-US"
          className="display-number mt-1 block text-6xl font-semibold"
        />
        <p className="mt-1 h-5 text-sm text-muted-foreground">
          {transactions > 0 && oldest && `Back to ${formatDay(oldest)}`}
        </p>
      </div>
      <ul className="divide-y divide-border border-y border-border text-sm" aria-live="polite">
        {steps.map((step) => (
          <li key={step.label} className="flex h-11 items-center gap-3">
            {step.isDone ? (
              <Check className="size-4 text-positive" aria-label="Done" />
            ) : (
              <LoaderCircle
                className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
                aria-label="Reading"
              />
            )}
            <span className="flex-1">{step.label}</span>
            {/* The big number says this one already, and would be read out on every page. */}
            {step.label !== "Transactions" && (
              <span className="tabular-nums text-muted-foreground">{step.count}</span>
            )}
          </li>
        ))}
      </ul>
      <Button variant="ghost" className="justify-self-end pointer-coarse:h-11" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

const sumOf = (accounts: ImportedAccount[]) => accounts.reduce((sum, { value }) => sum + value, 0);
const plural = (count: number, noun: string) =>
  `${count.toLocaleString("en-US")} ${noun}${count === 1 ? "" : "s"}`;

function Review({ data, onClose }: { data: ImportedData; onClose: () => void }) {
  const { state, spending, updateSpending } = useBudget();
  const base = getImportBase(state);
  const accounts = useMemo(
    () =>
      data.accounts
        // Empty ones only matter when they need bringing down to zero.
        .filter((account) => account.value > 0 || isInPlan(base, account))
        .sort((a, b) => b.value - a.value),
    [data, base],
  );
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => {
    // Whatever was left out last time stays out until it's ticked.
    const known = accounts.filter((account) => isInPlan(base, account));
    return new Set((known.length > 0 ? known : accounts).map(({ id }) => id));
  });
  const [withTransactions, setWithTransactions] = useState(data.transactions.length > 0);
  const [replacesUnlisted, setReplacesUnlisted] = useState(true);

  const unlisted = getUnlisted(base);
  const picked = accounts.filter(({ id }) => chosen.has(id));
  const owned = picked.filter(({ side }) => side === "own");
  const owed = picked.filter(({ side }) => side === "owe");
  const isNothing = picked.length === 0 && !withTransactions;

  const toggle = (id: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const submit = () => {
    const { plan, log } = applyImport(state, spending, data, {
      accountIds: chosen,
      withTransactions,
      replacesUnlisted,
    });
    const parts = [
      picked.length > 0 && plural(picked.length, "account"),
      withTransactions && plural(data.transactions.length, "transaction"),
    ].filter(Boolean);
    updateSpending(log, `Imported ${parts.join(" and ")}`, { announce: true, plan });
    onClose();
    const latest = data.transactions.reduce((last, { date }) => (date > last ? date : last), "");
    if (withTransactions && latest) openTransactions(latest.slice(0, 7));
    else setDashboardView("plan");
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div>
        <p className="text-sm text-muted-foreground">
          Net worth of these accounts{data.currency && `, in ${data.currency}`}
        </p>
        <Money
          whole
          value={sumOf(owned) - sumOf(owed)}
          className="display-number mt-1 block text-5xl font-semibold"
        />
        {/* The list scrolls, so debts may be out of sight below. */}
        {owed.length > 0 && (
          <p className="mt-1 text-sm tabular-nums text-muted-foreground">
            {formatWholeMoney(sumOf(owned))} owned, less {formatWholeMoney(sumOf(owed))} owed
          </p>
        )}
      </div>

      <div className="-mx-2 max-h-[min(20rem,40dvh)] overflow-y-auto overscroll-contain px-2">
        {(["own", "owe"] as const).map((side) => {
          const list = accounts.filter((account) => account.side === side);
          if (list.length === 0) return null;
          return (
            <section key={side} aria-label={side === "own" ? "What you own" : "What you owe"} className="mb-3">
              <h3 className="flex justify-between gap-4 border-b border-border pb-2 text-sm font-semibold">
                {side === "own" ? "Assets" : "Debts"}
                <span className="tabular-nums">{formatWholeMoney(sumOf(side === "own" ? owned : owed))}</span>
              </h3>
              <ul>
                {list.map((account) => (
                  <li key={account.id}>
                    <CheckRow
                      isChecked={chosen.has(account.id)}
                      onChange={() => toggle(account.id)}
                      label={account.label}
                      detail={side === "own" ? ASSET_KINDS[account.kind].label : undefined}
                      value={formatMoney(account.value)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {accounts.length === 0 && (
          <p className="text-sm text-muted-foreground">No accounts with a balance.</p>
        )}
      </div>

      <div className="border-y border-border">
        <CheckRow
          isChecked={withTransactions}
          isDisabled={data.transactions.length === 0}
          onChange={() => setWithTransactions(!withTransactions)}
          label={plural(data.transactions.length, "transaction")}
          detail={`Since ${formatDay(data.since)}`}
        />
        {unlisted > 0 && picked.length > 0 && (
          <CheckRow
            isChecked={replacesUnlisted}
            onChange={() => setReplacesUnlisted(!replacesUnlisted)}
            label={`Part of the ${formatWholeMoney(unlisted)} you entered`}
            detail="So your net worth doesn’t count it twice"
          />
        )}
      </div>

      <ul className="grid gap-1 text-xs text-muted-foreground empty:hidden">
        {base !== state && <li>This starts your own plan in place of the sample.</li>}
        {owed.some((account) => !isInPlan(base, account)) && (
          <li>Lunch Money doesn’t share interest or payments. Open a debt to add them.</li>
        )}
        {data.unpriced.length > 0 && <li>No price for some of {data.unpriced.join(", ")}, so that’s left out.</li>}
      </ul>

      <div className="flex justify-end gap-2">
        <Button variant="ghost" className="pointer-coarse:h-11" onClick={onClose}>
          Cancel
        </Button>
        <Button className="pointer-coarse:h-11" disabled={isNothing} onClick={submit}>
          Import
        </Button>
      </div>
    </div>
  );
}

interface CheckRowProps {
  isChecked: boolean;
  isDisabled?: boolean;
  onChange: () => void;
  label: string;
  detail?: string;
  value?: string;
}

function CheckRow({ isChecked, isDisabled, onChange, label, detail, value }: CheckRowProps) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex min-h-11 cursor-pointer items-center gap-3 py-1.5 text-sm transition-opacity",
        !isChecked && "opacity-55",
      )}
    >
      <input
        id={id}
        type="checkbox"
        checked={isChecked}
        disabled={isDisabled}
        onChange={onChange}
        className="size-4 shrink-0 accent-foreground"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
      </span>
      {value && <span className="shrink-0 tabular-nums">{value}</span>}
    </label>
  );
}
