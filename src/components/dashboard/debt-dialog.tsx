"use client";

import { useState } from "react";
import { SelectField, SHEET_CLASS, TextField } from "@/components/dashboard/form-fields";
import { HistoryButton, HistoryDialog } from "@/components/dashboard/history-dialog";
import { MonthField } from "@/components/dashboard/lab-fields";
import type { PastStart } from "@/components/rewind/past-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useBudget } from "@/lib/budget-context";
import {
  getCategoriesInTreeOrder,
  getCategoryPathLabel,
} from "@/lib/budget-plan";
import {
  getInterestPlusExtra,
  guessRepayment,
  needsRepayment,
  suggestDebtCategory,
  toLoan,
} from "@/lib/debt";
import { addMonths, monthName, toMonthKey } from "@/lib/lab";
import { loanPayoff, loanSchedule } from "@/lib/loan";
import { parseAmount } from "@/lib/money-input";
import { formatDuration } from "@/lib/projection";
import { formatMoney, formatMonth, formatWholeMoney } from "@/lib/utils";
import type { DebtDetails, Repayment } from "@/types/budget";

interface DebtDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The budget item whose debt to change, or null to add one. */
  itemId: string | null;
}

/** What you owe, what it costs, and when it's gone. */
export function DebtDialog({ open, onOpenChange, itemId }: DebtDialogProps) {
  const [history, setHistory] = useState<PastStart | null>(null);
  if (history) {
    return (
      <HistoryDialog
        start={history}
        onClose={() => {
          setHistory(null);
          onOpenChange(false);
        }}
      />
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={SHEET_CLASS}>
        <DialogHeader className="text-left">
          <DialogTitle>{itemId ? "Debt" : "Add a debt"}</DialogTitle>
          <DialogDescription className="group-data-[keyboard=open]/dialog:sr-only">
            A loan, card or line of credit. Your forecast follows how you pay it.
          </DialogDescription>
        </DialogHeader>
        <DebtForm itemId={itemId} onClose={() => onOpenChange(false)} onHistory={setHistory} />
      </DialogContent>
    </Dialog>
  );
}

const ADD_NEW = "new";

type Kind = Repayment["kind"] | "monthly";

const KINDS: Record<Kind, string> = {
  monthly: "The same amount every month",
  statement: "In full, every statement",
  interest: "Interest only, plus extra payments",
  once: "All at once, later",
};

const EVERY: [months: number, label: string][] = [
  [1, "Every month"],
  [2, "Every 2 months"],
  [3, "Every 3 months"],
  [4, "Every 4 months"],
  [6, "Every 6 months"],
  [12, "Once a year"],
];

/** An amount that can be left out. */
function parseOptional(text: string): number | null {
  return text.trim() ? parseAmount(text) : 0;
}

function DebtForm({ itemId, onClose, onHistory }: {
  itemId: string | null;
  onClose: () => void;
  onHistory: (start: PastStart) => void;
}) {
  const { state, setDebt, removeDebt } = useBudget();
  const editing = state.budgetItems.find((item) => item.id === itemId);
  const categories = getCategoriesInTreeOrder(state).map(({ category }) => category);
  // A payment that's already in the plan shouldn't be counted twice.
  const payments = editing
    ? []
    : state.budgetItems.filter((item) => !item.debt && !item.fromPay && item.amount > 0);

  const [paymentId, setPaymentId] = useState(ADD_NEW);
  const [label, setLabel] = useState(editing?.label ?? "");
  const [balanceText, setBalanceText] = useState(() => String(editing?.debt?.balance ?? ""));
  const [rateText, setRateText] = useState(() => String(editing?.debt?.annualRate ?? ""));
  const [amountText, setAmountText] = useState(() => String(editing?.amount || ""));
  const saved = editing?.debt?.repayment;
  const [chosenKind, setChosenKind] = useState<Kind | null>(() =>
    editing?.debt && !needsRepayment({ amount: editing.amount, debt: editing.debt })
      ? (saved?.kind ?? "monthly")
      : null,
  );
  // Until it's chosen, go by the name: a card is usually paid in full.
  const kind = chosenKind ?? guessRepayment(label);
  const [extraText, setExtraText] = useState(() =>
    saved?.kind === "interest" && saved.extra > 0 ? String(saved.extra) : "",
  );
  const [everyMonths, setEveryMonths] = useState(() =>
    saved?.kind === "interest" ? saved.everyMonths : 1,
  );
  const thisMonth = toMonthKey(new Date());
  const [month, setMonth] = useState(() =>
    saved?.kind === "once" && saved.month >= thisMonth ? saved.month : addMonths(thisMonth, 3),
  );
  // One that's already paid from somewhere stays there, Unassigned ("") included.
  const [chosenCategoryId, setChosenCategoryId] = useState<string | null>(() =>
    editing && editing.amount > 0 ? (editing.categoryId ?? "") : null,
  );
  const categoryId = chosenCategoryId ?? suggestDebtCategory(state, label) ?? "";

  const balance = parseAmount(balanceText);
  const annualRate = rateText.trim() ? parseAmount(rateText.replace(/%\s*$/, "")) : 0;
  const typedAmount = kind === "monthly" ? parseAmount(amountText) : parseOptional(amountText);
  const extra = parseOptional(extraText);
  const repayment: Repayment | undefined =
    kind === "monthly"
      ? undefined
      : kind === "interest"
        ? { kind, extra: extra ?? 0, everyMonths }
        : kind === "once"
          ? { kind, month }
          : { kind };
  const amount =
    repayment?.kind === "interest"
      ? extra === null
        ? null
        : getInterestPlusExtra({ balance: balance ?? 0, annualRate: annualRate ?? 0 }, repayment)
      : typedAmount;
  const isReady =
    label.trim() !== "" &&
    balance !== null &&
    balance > 0 &&
    annualRate !== null &&
    annualRate <= 100 &&
    amount !== null &&
    (kind !== "monthly" || amount > 0);

  const choosePayment = (id: string) => {
    setPaymentId(id);
    const payment = payments.find((item) => item.id === id);
    if (!payment) return;
    setLabel(payment.label);
    setAmountText(String(payment.amount));
  };

  const save = () => {
    if (!isReady) return;
    setDebt(editing?.id ?? (paymentId === ADD_NEW ? null : paymentId), {
      label: label.trim(),
      amount,
      debt: { balance, annualRate, ...(repayment && { repayment }) },
      // One picked from the plan stays where it is
      categoryId: paymentId === ADD_NEW ? categoryId || null : undefined,
    });
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!isReady) return;
    save();
    onClose();
  };

  const openHistory = () => {
    if (!editing?.debt) {
      return onHistory({
        draft: { kind: "loan", name: label.trim(), rate: rateText, payment: kind === "monthly" ? amountText : "", owed: balanceText, isLine: kind === "interest" },
      });
    }
    const { debt } = editing;
    const isChanged = label.trim() !== editing.label || balance !== debt.balance || annualRate !== debt.annualRate || amount !== editing.amount
      || JSON.stringify(repayment) !== JSON.stringify(debt.repayment) || (amount > 0 && (categoryId || null) !== editing.categoryId);
    if (isChanged) save();
    onHistory({ appId: editing.id });
  };

  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {payments.length > 0 && (
        <SelectField label="Payment" value={paymentId} onChange={choosePayment}>
          <option value={ADD_NEW}>Not in my plan yet</option>
          {payments.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label} ({formatMoney(item.amount)})
            </option>
          ))}
        </SelectField>
      )}
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Name" value={label} onChange={setLabel} placeholder="Car loan" autoFocus />
        <TextField
          label="You owe"
          value={balanceText}
          onChange={setBalanceText}
          placeholder="18,000"
          inputMode="decimal"
          aria-invalid={balanceText !== "" && balance === null}
          className="tabular-nums"
        />
      </div>
      <SelectField
        label="Repayment"
        value={kind}
        onChange={(value) => setChosenKind(value as Kind)}
      >
        {Object.entries(KINDS).map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </SelectField>
      {kind === "statement" ? (
        <div>
          <TextField
            label="Add to monthly spending (optional)"
            unit="a month"
            value={amountText}
            onChange={setAmountText}
            placeholder="0"
            inputMode="decimal"
            aria-invalid={amount === null}
            className="pr-20 tabular-nums"
          />
          <p className="mt-1.5 text-xs text-muted-foreground">
            Only what you put on this card that isn’t in your plan yet, so nothing counts twice.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label="Interest"
            unit="% a year"
            value={rateText}
            onChange={setRateText}
            placeholder={kind === "once" ? "0" : "6.5"}
            inputMode="decimal"
            aria-invalid={annualRate === null || annualRate > 100}
            className="pr-20 tabular-nums"
          />
          {kind === "interest" ? (
            <TextField
              label="Extra payment"
              value={extraText}
              onChange={setExtraText}
              placeholder="2,000"
              inputMode="decimal"
              aria-invalid={extra === null}
              className="tabular-nums"
            />
          ) : (
            <TextField
              label={kind === "once" ? "Set aside (optional)" : "You pay"}
              unit="a month"
              value={amountText}
              onChange={setAmountText}
              placeholder={kind === "once" ? "0" : "420"}
              inputMode="decimal"
              aria-invalid={amountText !== "" && amount === null}
              className="pr-20 tabular-nums"
            />
          )}
        </div>
      )}
      {kind === "interest" && (
        <SelectField
          label="How often"
          value={everyMonths}
          onChange={(value) => setEveryMonths(Number(value))}
        >
          {EVERY.map(([months, name]) => (
            <option key={months} value={months}>
              {name}
            </option>
          ))}
          {!EVERY.some(([months]) => months === everyMonths) && (
            <option value={everyMonths}>Every {everyMonths} months</option>
          )}
        </SelectField>
      )}
      {kind === "once" && (
        <MonthField label="Pay it off in" value={month} thisMonth={thisMonth} onChange={setMonth} />
      )}
      {paymentId === ADD_NEW && amount !== null && amount > 0 && (
        <SelectField
          label={kind === "statement" ? "Count it in" : "Count the payment in"}
          value={categoryId}
          onChange={setChosenCategoryId}
        >
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {getCategoryPathLabel(state, category.id)}
            </option>
          ))}
          <option value="">Unassigned</option>
        </SelectField>
      )}

      {balance !== null &&
        balance > 0 &&
        annualRate !== null &&
        amount !== null &&
        (kind !== "monthly" || amount > 0) && (
          <PayoffSummary amount={amount} debt={{ balance, annualRate, repayment }} />
        )}

      {(kind === "monthly" || kind === "interest") && paymentId === ADD_NEW && (
        <HistoryButton onClick={openHistory}>When it began, and what you’ve paid</HistoryButton>
      )}

      <div className="flex items-center justify-end gap-2">
        {editing?.debt && (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto text-muted-foreground hover:text-negative pointer-coarse:h-11"
            onClick={() => {
              removeDebt(editing.id);
              onClose();
            }}
          >
            Stop tracking
          </Button>
        )}
        <Button type="submit" disabled={!isReady} className="pointer-coarse:h-11">
          {editing ? "Save" : "Add debt"}
        </Button>
      </div>
    </form>
  );
}

function PayoffSummary({ amount, debt }: { amount: number; debt: DebtDetails }) {
  const { balance, annualRate, repayment } = debt;
  const loan = toLoan({ amount, debt });
  const payoff = loanPayoff(loan);
  const interest = (balance * annualRate) / 100 / 12;

  if (repayment?.kind === "statement") {
    return (
      <Summary label="Next statement" figure={formatMoney(balance)}>
        Comes out of your money once, with no interest. What you buy after that is already in your plan.
      </Summary>
    );
  }
  if (repayment?.kind === "once") {
    const months = loan.clearsIn ?? 1;
    const due = balance + (payoff?.interest ?? 0);
    const aside = months > 1 ? (loanSchedule(loan, months - 1).at(-1)?.held ?? 0) : 0;
    // The last month's share is there by the time it's due
    const covered = Math.min(due, aside + amount);
    return (
      <Summary label={`Due in ${monthName(repayment.month)}`} figure={formatMoney(due)}>
        {payoff && payoff.interest >= 1 && `Includes ${formatWholeMoney(payoff.interest)} in interest. `}
        {covered >= due - 0.005
          ? "What you set aside covers it."
          : covered > 0
            ? `You’ll have ${formatWholeMoney(covered)} set aside. The rest comes out of your savings.`
            : `Comes out of your savings that month. Setting aside ${formatWholeMoney(Math.ceil(due / months))} a month would cover it.`}
      </Summary>
    );
  }
  if (repayment?.kind === "interest" && repayment.extra === 0) {
    return (
      <Summary label="For now" figure={interest > 0 ? `${formatMoney(interest)} a month` : "No payments"}>
        {interest > 0 ? "That covers the interest. " : ""}You’ll keep owing {formatWholeMoney(balance)} until
        you add extra payments.
      </Summary>
    );
  }
  return payoff ? (
    <Summary label="Paid off in" figure={formatDuration(payoff.months)}>
      {formatMonth(payoff.months)}
      {payoff.interest >= 1 && `, after ${formatWholeMoney(payoff.interest)} in interest`}
      {repayment?.kind === "interest" &&
        (interest > 0 || repayment.everyMonths > 1) &&
        `. About ${formatWholeMoney(amount)} a month in your plan${interest > 0 ? `, ${formatWholeMoney(interest)} of it interest` : ""}.`}
    </Summary>
  ) : (
    <div className="rounded-xl bg-muted p-4" aria-live="polite">
      <p className="text-sm text-negative">
        {interest >= amount
          ? `Interest alone is about ${formatMoney(interest)} a month, so this payment never clears it.`
          : "At this pace it takes more than 100 years."}
      </p>
    </div>
  );
}

function Summary({
  label,
  figure,
  children,
}: {
  label: string;
  figure: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl bg-muted p-4" aria-live="polite">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-2xl font-semibold tracking-tight tabular-nums">{figure}</p>
      <p className="mt-1 text-sm text-muted-foreground">{children}</p>
    </div>
  );
}
