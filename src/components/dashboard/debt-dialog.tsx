"use client";

import { useState } from "react";
import { SelectField, SHEET_CLASS, TextField } from "@/components/dashboard/form-fields";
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
  isSavingsCategory,
} from "@/lib/budget-plan";
import { loanPayoff } from "@/lib/loan";
import { parseAmount } from "@/lib/money-input";
import { formatDuration } from "@/lib/projection";
import { formatMoney, formatMonth, formatWholeMoney } from "@/lib/utils";

interface DebtDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The budget item whose debt to change, or null to add one. */
  itemId: string | null;
}

/** What you owe, what it costs, and when it's gone. */
export function DebtDialog({ open, onOpenChange, itemId }: DebtDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={SHEET_CLASS}>
        <DialogHeader className="text-left">
          <DialogTitle>{itemId ? "Debt" : "Add a debt"}</DialogTitle>
          <DialogDescription className="group-data-[keyboard=open]/dialog:sr-only">
            A mortgage, loan or card. See when it’s paid off and what the interest costs.
          </DialogDescription>
        </DialogHeader>
        <DebtForm itemId={itemId} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

const ADD_NEW = "new";
const LOOKS_LIKE_DEBT = /debt|loan|credit/i;

function DebtForm({ itemId, onClose }: { itemId: string | null; onClose: () => void }) {
  const { state, setDebt, removeDebt } = useBudget();
  const editing = state.budgetItems.find((item) => item.id === itemId);
  const categories = getCategoriesInTreeOrder(state).map(({ category }) => category);
  const spending = categories.filter((category) => !isSavingsCategory(state, category.id));
  // A payment that's already in the plan shouldn't be counted twice.
  const payments = editing
    ? []
    : state.budgetItems.filter((item) => !item.debt && !item.fromPay && item.amount > 0);

  const [paymentId, setPaymentId] = useState(ADD_NEW);
  const [label, setLabel] = useState(editing?.label ?? "");
  const [balanceText, setBalanceText] = useState(() => String(editing?.debt?.balance ?? ""));
  const [rateText, setRateText] = useState(() => String(editing?.debt?.annualRate ?? ""));
  const [amountText, setAmountText] = useState(() => String(editing?.amount ?? ""));
  const [categoryId, setCategoryId] = useState(
    () =>
      (spending.find((category) => LOOKS_LIKE_DEBT.test(category.name)) ?? spending[0] ?? categories[0])
        ?.id ?? "",
  );

  const balance = parseAmount(balanceText);
  const annualRate = rateText.trim() ? parseAmount(rateText.replace(/%\s*$/, "")) : 0;
  const amount = parseAmount(amountText);
  const isReady =
    label.trim() !== "" &&
    balance !== null &&
    balance > 0 &&
    annualRate !== null &&
    annualRate <= 100 &&
    amount !== null;

  const choosePayment = (id: string) => {
    setPaymentId(id);
    const payment = payments.find((item) => item.id === id);
    if (!payment) return;
    setLabel(payment.label);
    setAmountText(String(payment.amount));
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!isReady) return;
    setDebt(editing?.id ?? (paymentId === ADD_NEW ? null : paymentId), {
      label: label.trim(),
      amount,
      debt: { balance, annualRate },
      categoryId: categoryId || null,
    });
    onClose();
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
        <TextField
          label="Interest"
          unit="% a year"
          value={rateText}
          onChange={setRateText}
          placeholder="6.5"
          inputMode="decimal"
          aria-invalid={annualRate === null || annualRate > 100}
          className="pr-20 tabular-nums"
        />
        <TextField
          label="You pay"
          unit="a month"
          value={amountText}
          onChange={setAmountText}
          placeholder="420"
          inputMode="decimal"
          aria-invalid={amountText !== "" && amount === null}
          className="pr-20 tabular-nums"
        />
      </div>
      {!editing && paymentId === ADD_NEW && (
        <SelectField label="Count the payment in" value={categoryId} onChange={setCategoryId}>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {getCategoryPathLabel(state, category.id)}
            </option>
          ))}
          <option value="">Unassigned</option>
        </SelectField>
      )}

      {balance !== null && balance > 0 && annualRate !== null && amount !== null && (
        <PayoffSummary balance={balance} annualRate={annualRate} payment={amount} />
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

function PayoffSummary({
  balance,
  annualRate,
  payment,
}: {
  balance: number;
  annualRate: number;
  payment: number;
}) {
  const payoff = loanPayoff({ balance, annualRate, payment });
  const interest = (balance * annualRate) / 100 / 12;

  return (
    <div className="rounded-xl bg-muted p-4" aria-live="polite">
      {payoff ? (
        <>
          <p className="text-xs text-muted-foreground">Paid off in</p>
          <p className="mt-0.5 text-2xl font-semibold tracking-tight">{formatDuration(payoff.months)}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {formatMonth(payoff.months)}
            {payoff.interest >= 1 && `, after ${formatWholeMoney(payoff.interest)} in interest`}
          </p>
        </>
      ) : (
        <p className="text-sm text-negative">
          {interest >= payment
            ? `Interest alone is about ${formatMoney(interest)} a month, so this payment never clears it.`
            : "At this pace it takes more than 100 years."}
        </p>
      )}
    </div>
  );
}
