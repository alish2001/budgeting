"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import NumberFlow from "@number-flow/react";
import { Check, ExternalLink, LoaderCircle } from "lucide-react";
import { SelectField, SHEET_CLASS, TextField } from "@/components/dashboard/form-fields";
import { KEYS_PAGE, LunchMoneyConnection } from "@/components/dashboard/lunch-money-connection";
import { Money } from "@/components/dashboard/money";
import { Segmented } from "@/components/dashboard/segmented";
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
  needsRate,
  type ImportedAccount,
  type ImportedData,
} from "@/lib/account-import";
import { ASSET_KINDS, getUnlisted } from "@/lib/assets";
import { localToday } from "@/lib/bank-csv";
import { useBanksSync } from "@/lib/banks-sync";
import { useBudget } from "@/lib/budget-context";
import { guessRate } from "@/lib/debt-rates";
import { useDesignLanguage } from "@/lib/design-language-context";
import {
  LunchMoneyError,
  readLunchMoney,
  type LunchMoneyFailure,
  type LunchMoneyProgress,
} from "@/lib/lunch-money";
import { readWithSavedKey, requestSync, useLunchMoneySync } from "@/lib/lunch-money-sync";
import { parseAmount } from "@/lib/money-input";
import {
  draftPlan,
  getUsualArrangement,
  headingFor,
  INCOME_HEADING,
  USUAL_MONTHS,
  type Arrangement,
  type DraftRow,
  type PlanDraft,
  type PlannedRow,
} from "@/lib/plan-draft";
import { plainName } from "@/lib/spending";
import { openOverview, setDashboardView } from "@/lib/url-state";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";
import type { BudgetPlan } from "@/types/budget";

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
  | { name: "connected" }
  | { name: "key"; error?: string }
  | { name: "reading"; progress: LunchMoneyProgress }
  /** With the key, when it's to be kept, or null for the one that is. */
  | { name: "review"; data: ImportedData; keep: { key: string | null; since: string; once?: boolean } | null };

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
  const { connection } = useLunchMoneySync();
  const [stage, setStage] = useState<Stage>(connection?.isSaved && !connection.isPaused ? { name: "connected" } : { name: "key" });
  const [isKept, setIsKept] = useState(true);
  const canKeep = connection?.canSave ?? false;
  const hasKey = connection?.isSaved ?? false;
  const [isOtherKey, setIsOtherKey] = useState(false);
  const usesSaved = hasKey && !isOtherKey;
  const [key, setKey] = useState("");
  const [months, setMonths] = useState(12);
  const running = useRef<AbortController | null>(null);

  useEffect(() => () => running.current?.abort(), []);

  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = key.trim();
    if (!usesSaved && !trimmed) return setStage({ name: "key", error: "Paste your key first." });
    // Anything outside plain ASCII can't go in a request header, and no key has it.
    if (!usesSaved && !/^[\x21-\x7e]+$/.test(trimmed)) return setStage({ name: "key", error: FAILURES.key });

    const since = monthsAgo(months);
    const controller = new AbortController();
    running.current = controller;
    setStage({ name: "reading", progress: { transactions: 0, isDone: false } });
    try {
      const data = usesSaved
        ? await readWithSavedKey(since, controller.signal)
        : await readLunchMoney({
        key: trimmed,
        since,
        until: localToday(),
        signal: controller.signal,
        onProgress: (progress) => {
          if (!controller.signal.aborted) setStage({ name: "reading", progress });
        },
      });
      setKey("");
      setStage({ name: "review", data, keep: usesSaved ? { key: null, since } : connection ? { key: trimmed, since, once: !canKeep || !isKept } : null });
    } catch (error) {
      if (controller.signal.aborted) return;
      const reason = error instanceof LunchMoneyError ? error.reason : "failed";
      setStage({ name: "key", error: FAILURES[reason] });
    }
  };

  return (
    <>
      <DialogHeader className="text-left">
        <DialogTitle>{stage.name === "connected" ? "Lunch Money" : "Import from Lunch Money"}</DialogTitle>
        <DialogDescription className="group-data-[keyboard=open]/dialog:sr-only">
          {stage.name === "connected" &&
            (connection?.isSaved
              ? "Accounts, transactions and categories here follow Lunch Money. Nothing changes there."
              : "Not syncing any more.")}
          {stage.name === "key" && "Brings in your balances, your transactions, and a plan made from what you usually spend."}
          {stage.name === "reading" && "Reading only. Nothing changes in Lunch Money."}
          {stage.name === "review" && "Untick anything you’d rather leave out. Nothing changes until you import."}
        </DialogDescription>
      </DialogHeader>
      {stage.name === "connected" && <LunchMoneyConnection onImport={() => setStage({ name: "key" })} />}
      {stage.name === "key" && (
        <form onSubmit={start} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {usesSaved ? (
            <div className="flex items-center justify-between gap-3 border-y border-border py-2 text-sm">
              Using your saved key
              <Button type="button" variant="ghost" className="-mr-3 text-muted-foreground pointer-coarse:h-11" onClick={() => setIsOtherKey(true)}>
                Use another
              </Button>
            </div>
          ) : <TextField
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
          />}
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
          {canKeep && !usesSaved && (
            <div className="border-y border-border">
              <CheckRow
                isChecked={isKept}
                onChange={() => setIsKept(!isKept)}
                label="Keep in sync"
                detail="Sync from Settings whenever you want"
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {usesSaved || (canKeep && isKept)
              ? "The key is encrypted and saved to your account. It’s only used to read, and you can remove it here."
              : connection ? "Your key is used to read Lunch Money for this import only. It isn’t saved."
              : "The key goes from this browser straight to Lunch Money and isn’t saved, so you’ll paste it again next time."}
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
      {stage.name === "review" && <Review data={stage.data} keep={stage.keep} onClose={onClose} />}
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

interface ReviewProps {
  data: ImportedData;
  keep: { key: string | null; since: string; once?: boolean } | null;
  onClose: () => void;
}

function Review({ data, keep, onClose }: ReviewProps) {
  const { state, spending, updateSpending } = useBudget();
  const { designLanguage } = useDesignLanguage();
  const [step, setStep] = useState<"accounts" | "plan">("accounts");
  // A blank plan standing in for the sample has to stay the same one between renders.
  const [base] = useState(() => getImportBase(state));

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
  const [withTransactions, setWithTransactions] = useState((data.preview?.count ?? data.transactions.length) > 0);
  const [replacesUnlisted, setReplacesUnlisted] = useState(true);

  const [over, setOver] = useState(USUAL_MONTHS);
  const draft = useMemo(() => draftPlan(base, data, over), [base, data, over]);
  const [arrangement, setArrangement] = useState(() => getUsualArrangement(draft));
  const [planned, setPlanned] = useState<ReadonlySet<string>>(() => {
    // Once most of it is in the plan, the rest was probably left out on purpose.
    if (draft.planned.length >= draft.rows.length) return new Set();
    const hasIncome = base.incomeItems.some(({ amount }) => amount > 0);
    return new Set(draft.rows.filter(({ isIncome }) => !(isIncome && hasIncome)).map(({ key }) => key));
  });
  const [amounts, setAmounts] = useState<Record<string, string>>({});

  const [rates, setRates] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      accounts.filter((account) => needsRate(base, account)).map((account) => [account.id, String(guessRate(account, data.currency)?.rate ?? "")]),
    ),
  );

  const picked = accounts.filter(({ id }) => chosen.has(id));
  const isRatesReadable = picked.every(({ id }) => readRate(rates[id]) !== null);
  const items = draft.rows
    .filter(({ key }) => planned.has(key))
    .map((row) => ({ ...row, amount: parseAmount(amounts[row.key] ?? String(row.amount)) }));
  const readable = items.filter((row): row is DraftRow => row.amount !== null);
  const isNothing = picked.length === 0 && !withTransactions && items.length === 0;

  const submit = () => {
    const { plan, log } = applyImport(base, spending, data, {
      accountIds: chosen,
      withTransactions: withTransactions && !keep,
      replacesUnlisted,
      rates: Object.fromEntries(
        picked.map((account) => [account.id, account.isCard ? (guessRate(account, data.currency)?.rate ?? 0) : (readRate(rates[account.id]) ?? 0)]),
      ),
      draft: { rows: readable, arrangement, designLanguage },
    });
    const parts = [
      picked.length > 0 && plural(picked.length, "account"),
      withTransactions && plural((data.preview?.count ?? data.transactions.length), "transaction"),
      readable.length > 0 && plural(readable.length, "plan item"),
    ].filter((part) => part !== false);
    const receipt = `Imported ${new Intl.ListFormat("en-US").format(parts)}`;
    const pending = keep && (!keep.once || withTransactions);
    updateSpending(log, pending ? "Update plan from Lunch Money" : receipt, { announce: !pending, plan });
    if (keep && (!keep.once || withTransactions)) {
      requestSync({
        key: keep.key,
        once: keep.once,
        receipt,
        since: withTransactions ? keep.since : localToday(),
        leftOut: accounts.filter(({ id }) => !chosen.has(id)).map(({ id }) => id),
      });
    }
    onClose();
    const latest = data.preview?.latest ?? data.transactions.reduce((last, { date }) => (date > last ? date : last), "");
    if (withTransactions && latest && readable.length === 0) openOverview(latest.slice(0, 7));
    else setDashboardView("plan");
  };

  const hasPlanStep = draft.rows.length > 0;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {step === "accounts" ? (
        <AccountsStep
          data={data}
          base={base}
          isSampleReplaced={base !== state}
          accounts={accounts}
          chosen={chosen}
          onToggle={(id) => setChosen((current) => toggled(current, id))}
          rates={rates}
          onRateChange={(id, rate) => setRates((current) => ({ ...current, [id]: rate }))}
          withTransactions={withTransactions}
          onWithTransactionsChange={setWithTransactions}
          replacesUnlisted={replacesUnlisted}
          onReplacesUnlistedChange={setReplacesUnlisted}
        />
      ) : (
        <PlanStep
          draft={draft}
          arrangement={arrangement}
          onArrangementChange={setArrangement}
          onOverChange={setOver}
          planned={planned}
          onToggle={(key) => setPlanned((current) => toggled(current, key))}
          amounts={amounts}
          onAmountChange={(key, amount) => setAmounts((current) => ({ ...current, [key]: amount }))}
          items={readable}
        />
      )}
      <div className="flex justify-end gap-2">
        {step === "plan" ? (
          <Button variant="ghost" className="pointer-coarse:h-11" onClick={() => setStep("accounts")}>
            Back
          </Button>
        ) : (
          <Button variant="ghost" className="pointer-coarse:h-11" onClick={onClose}>
            Cancel
          </Button>
        )}
        {step === "accounts" && hasPlanStep ? (
          <Button className="pointer-coarse:h-11" disabled={!isRatesReadable} onClick={() => setStep("plan")}>
            Next: your plan
          </Button>
        ) : (
          <Button
            className="pointer-coarse:h-11"
            disabled={isNothing || !isRatesReadable || readable.length < items.length}
            onClick={submit}
          >
            Import
          </Button>
        )}
      </div>
    </div>
  );
}

function toggled(current: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(current);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** Nothing typed is no rate, and null is something that isn't one. */
function readRate(text = ""): number | null {
  if (!text.trim()) return 0;
  const rate = parseAmount(text.replace(/%\s*$/, ""));
  return rate !== null && rate <= 100 ? rate : null;
}

const LIST_CLASS = "-mx-2 max-h-[min(20rem,36dvh)] overflow-y-auto overscroll-contain px-2";
const LIST_HEADING_CLASS =
  "flex justify-between gap-4 border-b border-border pb-2 text-sm font-semibold";

interface AccountsStepProps {
  data: ImportedData;
  base: BudgetPlan;
  isSampleReplaced: boolean;
  accounts: ImportedAccount[];
  chosen: ReadonlySet<string>;
  onToggle: (id: string) => void;
  /** As typed, by account, for the debts that need one. */
  rates: Record<string, string>;
  onRateChange: (id: string, rate: string) => void;
  withTransactions: boolean;
  onWithTransactionsChange: (isOn: boolean) => void;
  replacesUnlisted: boolean;
  onReplacesUnlistedChange: (isOn: boolean) => void;
}

function AccountsStep({
  data,
  base,
  isSampleReplaced,
  accounts,
  chosen,
  onToggle,
  rates,
  onRateChange,
  withTransactions,
  onWithTransactionsChange,
  replacesUnlisted,
  onReplacesUnlistedChange,
}: AccountsStepProps) {
  const hasBanks = useBanksSync().state?.banks.some(({ isWaiting }) => !isWaiting) ?? false;
  const unlisted = getUnlisted(base);
  const picked = accounts.filter(({ id }) => chosen.has(id));
  const owned = picked.filter(({ side }) => side === "own");
  const owed = picked.filter(({ side }) => side === "owe");
  const added = owed.filter((account) => !isInPlan(base, account));

  return (
    <>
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

      <div className={LIST_CLASS}>
        {(["own", "owe"] as const).map((side) => {
          const list = accounts.filter((account) => account.side === side);
          if (list.length === 0) return null;
          return (
            <section key={side} aria-label={side === "own" ? "What you own" : "What you owe"} className="mb-3">
              <h3 className={LIST_HEADING_CLASS}>
                {side === "own" ? "Assets" : "Debts"}
                <span className="tabular-nums">{formatWholeMoney(sumOf(side === "own" ? owned : owed))}</span>
              </h3>
              <ul>
                {list.map((account) => (
                  <li key={account.id}>
                    <CheckRow
                      isChecked={chosen.has(account.id)}
                      onChange={() => onToggle(account.id)}
                      label={account.label}
                      detail={side === "own" ? ASSET_KINDS[account.kind].label : account.isCard ? "Credit card, paid in full" : undefined}
                      value={formatMoney(account.value)}
                    />
                    {chosen.has(account.id) && rates[account.id] !== undefined && (
                      <RateRow
                        label={account.label}
                        guess={guessRate(account, data.currency)}
                        rate={rates[account.id]}
                        onChange={(rate) => onRateChange(account.id, rate)}
                      />
                    )}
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
          isDisabled={(data.preview?.count ?? data.transactions.length) === 0}
          onChange={() => onWithTransactionsChange(!withTransactions)}
          label={plural((data.preview?.count ?? data.transactions.length), "transaction")}
          detail={`Since ${formatDay(data.since)}`}
        />
        {unlisted > 0 && picked.length > 0 && (
          <CheckRow
            isChecked={replacesUnlisted}
            onChange={() => onReplacesUnlistedChange(!replacesUnlisted)}
            label={`Part of the ${formatWholeMoney(unlisted)} you entered`}
            detail="So your net worth doesn’t count it twice"
          />
        )}
      </div>

      <ul className="grid gap-1 text-xs text-muted-foreground empty:hidden">
        {isSampleReplaced && <li>This starts your own plan in place of the sample.</li>}
        {added.length > 0 && (
          <li>
            {added.some(({ isCard }) => isCard) && "Credit cards are assumed paid every statement, so without interest. "}
            Open a debt to set how it’s repaid.
          </li>
        )}
        {hasBanks && <li>Untick accounts that a connected bank keeps up to date already, or they count twice. To have both, match them afterwards in Settings, under Accounts next to the bank.</li>}
        {data.unpriced.length > 0 && <li>No price for some of {data.unpriced.join(", ")}, so that’s left out.</li>}
      </ul>
    </>
  );
}

const ARRANGEMENTS: { value: Arrangement; label: string }[] = [
  { value: "groups", label: "Lunch Money groups" },
  { value: "starters", label: "Needs and wants" },
];

const AVERAGES = [3, 6, USUAL_MONTHS, 24];

interface PlanStepProps {
  draft: PlanDraft;
  arrangement: Arrangement;
  onArrangementChange: (arrangement: Arrangement) => void;
  /** How many months to average. */
  onOverChange: (months: number) => void;
  planned: ReadonlySet<string>;
  onToggle: (key: string) => void;
  amounts: Record<string, string>;
  onAmountChange: (key: string, amount: string) => void;
  /** The ticked rows, as they'll be added. */
  items: DraftRow[];
}

/** What a normal month looks like, ready to become the plan. */
function PlanStep({
  draft,
  arrangement,
  onArrangementChange,
  onOverChange,
  planned,
  onToggle,
  amounts,
  onAmountChange,
  items,
}: PlanStepProps) {
  const total = (rows: (DraftRow | PlannedRow)[]) =>
    [...new Map(rows.map((row) => ["itemId" in row ? row.itemId : row.key, row.amount])).values()].reduce((sum, amount) => sum + amount, 0);
  // In the source's own groups everything keeps its place there. Otherwise the plan's own order says more.
  const placeOf = (row: DraftRow | PlannedRow) =>
    "under" in row && row.under && !row.isIncome && arrangement === "starters" ? row.under : headingFor(row, arrangement);
  const spending = total([...items, ...draft.planned].filter(({ isIncome }) => !isIncome));
  const income = total([...items, ...draft.planned].filter(({ isIncome }) => isIncome));
  const added = total(items.filter(({ isIncome }) => !isIncome));
  const hasGroups = [...draft.rows, ...draft.planned].some(({ path, isIncome }) => !isIncome && path.length > 1);
  const averages = AVERAGES.filter((months) => months < draft.monthsAvailable);
  averages.push(Math.max(1, draft.monthsAvailable));
  const { monthly, thisMonth } = draft.uncategorized;

  const headings = new Map<string, (DraftRow | PlannedRow)[]>();
  for (const heading of [INCOME_HEADING, ...(arrangement === "starters" ? ["Needs", "Wants", "Savings"] : [])]) {
    headings.set(heading, []);
  }
  for (const row of [...draft.rows, ...draft.planned].sort((a, b) => b.amount - a.amount)) {
    const heading = placeOf(row);
    headings.set(heading, [...(headings.get(heading) ?? []), row]);
  }

  return (
    <>
      <div>
        <p className="text-sm text-muted-foreground">A typical month</p>
        <Money whole value={spending} className="display-number mt-1 block text-5xl font-semibold" />
        <p className="mt-1 text-sm tabular-nums text-muted-foreground">
          {income > 0 && `${formatWholeMoney(income)} coming in. `}
          {draft.planned.length > 0 && added > 0 && `${formatWholeMoney(added)} is new to your plan. `}
        </p>
        <label className="mt-1.5 flex w-fit items-center gap-2 text-sm text-muted-foreground">
          {draft.monthsAvailable === 0 ? "This month so far" : "Averages over"}
          {draft.monthsAvailable === 0 ? null : averages.length > 1 ? (
            <select
              value={draft.months}
              onChange={(event) => onOverChange(Number(event.target.value))}
              className="rounded-md border border-input bg-background px-1.5 py-0.5 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm pointer-coarse:h-11"
            >
              {averages.map((months) => (
                <option key={months} value={months}>
                  {months === draft.monthsAvailable ? `all ${months} months` : `the last ${months} months`}
                </option>
              ))}
            </select>
          ) : (
            draft.months === 1 ? "last month" : `the last ${draft.months} months`
          )}
        </label>
      </div>

      {hasGroups && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <Segmented
            label="Arrange by"
            options={ARRANGEMENTS}
            value={arrangement}
            onChange={onArrangementChange}
          />
          <p className="text-xs text-muted-foreground">
            {arrangement === "groups"
              ? "The same groups and categories as in Lunch Money."
              : "Sorted by name: rent, groceries and bills are needs, savings are savings, and the rest are wants. Move any of them later."}
          </p>
        </div>
      )}

      <div className={LIST_CLASS}>
        {[...headings].map(([heading, rows]) =>
          rows.length === 0 ? null : (
            <section key={heading} aria-label={heading} className="mb-3">
              <h3 className={LIST_HEADING_CLASS}>
                <span className="min-w-0 truncate">{heading}</span>
                <span className="pr-3 tabular-nums">
                  {formatWholeMoney(total([...items, ...draft.planned].filter((item) => placeOf(item) === heading)))}
                </span>
              </h3>
              <ul>
                {rows.map((row) => {
                  if ("under" in row) return <InPlanRow key={row.key} row={row} heading={heading} />;
                  const amount = amounts[row.key] ?? String(row.amount);
                  return (
                    <li key={row.key} className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <CheckRow
                          isChecked={planned.has(row.key)}
                          onChange={() => onToggle(row.key)}
                          label={row.label}
                        />
                      </div>
                      <input
                        aria-label={`${row.label} a month`}
                        value={amount}
                        onChange={(event) => onAmountChange(row.key, event.target.value)}
                        inputMode="decimal"
                        autoComplete="off"
                        disabled={!planned.has(row.key)}
                        aria-invalid={planned.has(row.key) && parseAmount(amount) === null}
                        className="h-9 w-24 shrink-0 rounded-md border border-transparent bg-transparent px-3 text-right text-base tabular-nums outline-none transition-colors hover:border-input focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-55 aria-invalid:border-negative md:text-sm pointer-coarse:h-11 pointer-coarse:border-input"
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          ),
        )}
        {(monthly > 0 || thisMonth > 0) && (
          <section aria-label="Uncategorized" className="mb-3 border-t border-dashed border-border pt-2">
            <h3 className="flex justify-between gap-4 text-sm font-semibold">
              Uncategorized {monthly > 0 && <span className="pr-3 tabular-nums">{formatWholeMoney(monthly)}</span>}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Not in your plan. {thisMonth > 0 && `${formatWholeMoney(thisMonth)} so far this month, to sort in Transactions.`}
            </p>
          </section>
        )}
      </div>
    </>
  );
}

/** Here already, so the import leaves it alone. */
function InPlanRow({ row, heading }: { row: PlannedRow; heading: string }) {
  const isRenamed = row.plannedAs.toLowerCase() !== row.label.toLowerCase();
  const isElsewhere = row.under !== null && plainName(row.under) !== plainName(heading);
  return (
    <li className="flex min-h-11 items-center gap-3 py-1.5 text-sm text-muted-foreground">
      <Check className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{row.label}</span>
        <span className="block text-xs">
          Already in your plan{isRenamed && ` as ${row.plannedAs}`}{isElsewhere && `, under ${row.under}`}. Won’t be added twice
        </span>
      </span>
      <span className="shrink-0 pr-3 tabular-nums">{formatWholeMoney(row.amount)}</span>
    </li>
  );
}

interface RateRowProps {
  label: string;
  guess: ReturnType<typeof guessRate>;
  rate: string;
  onChange: (rate: string) => void;
}

/** No source says what a debt costs, so this asks, starting from what's usual. */
function RateRow({ label, guess, rate, onChange }: RateRowProps) {
  const isGuess = guess !== null && readRate(rate) === guess.rate;
  return (
    <div className="-mt-1 flex items-center gap-3 pb-2 pl-7 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1">
        {isGuess ? `Our guess for a ${guess.what}. Change it to yours` : "Interest a year. Leave it empty if you’re not sure"}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <input
          aria-label={`${label} interest a year, in percent`}
          value={rate}
          onChange={(event) => onChange(event.target.value)}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={readRate(rate) === null}
          className={cn(
            "h-9 w-18 rounded-md border border-input bg-transparent px-2 text-right text-base tabular-nums text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 aria-invalid:border-negative md:text-sm pointer-coarse:h-11",
            isGuess && "border-dashed text-muted-foreground",
          )}
        />
        %
      </span>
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
