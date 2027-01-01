"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { SHEET_CLASS } from "@/components/dashboard/form-fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAccountCount } from "@/lib/account-read";
import { useOwner } from "@/lib/account";
import { useBudget } from "@/lib/budget-context";
import { getDebts } from "@/lib/debt";
import { useBanksSync } from "@/lib/banks-sync";
import { useLunchMoneySync } from "@/lib/lunch-money-sync";
import { startOver } from "@/lib/start-over";

interface StartOverDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDownloadBackup: () => void;
}

export function StartOverDialog({ open, onOpenChange, onDownloadBackup }: StartOverDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={SHEET_CLASS}>
        <Question onCancel={() => onOpenChange(false)} onDownloadBackup={onDownloadBackup} />
      </DialogContent>
    </Dialog>
  );
}

const PROBLEMS = {
  "signed-out": "You’ve been signed out, so nothing was erased. Sign in again, then start over.",
  unreachable: "Couldn’t reach your account, so nothing was erased. Try again when you’re online.",
};

const count = (amount: number, one: string, many = `${one}s`) => `${amount.toLocaleString("en-US")} ${amount === 1 ? one : many}`;

function Question({ onCancel, onDownloadBackup }: { onCancel: () => void; onDownloadBackup: () => void }) {
  const person = useOwner();
  const { state, savedBudgets, spending } = useBudget();
  const { connection, isSyncing } = useLunchMoneySync();
  const bankSync = useBanksSync();
  const hasBanks = (bankSync.state?.banks.length ?? 0) > 0;
  const [keepsKey, setKeepsKey] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const purchases = Math.max(useAccountCount(), spending.transactions.length);
  const items = state.incomeItems.length + state.budgetItems.length;
  const accounts = (state.settings.assets?.length ?? 0) + getDebts(state).length;
  const scenarios = state.scenarios?.length ?? 0;
  const going = [
    `Your plan, with ${count(items, "item")} and ${count(state.categories.length, "category", "categories")}`,
    accounts > 0 && `${count(accounts, "asset or debt", "assets and debts")}, with their history`,
    purchases > 0 && `${count(purchases, "transaction")}, with how they’re sorted and tagged`,
    scenarios > 0 && count(scenarios, "Lab simulation"),
    savedBudgets.length > 0 && count(savedBudgets.length, "saved plan"),
  ].filter((line) => line !== false);

  const erase = async () => {
    setIsBusy(true);
    setProblem("");
    const stopped = await startOver(keepsKey && (connection?.isSaved ?? false));
    // Stays busy while the page reloads
    if (!stopped) return;
    setIsBusy(false);
    setProblem(PROBLEMS[stopped]);
  };

  return (
    <>
      <DialogHeader className="text-left">
        <DialogTitle>Start over?</DialogTitle>
        <DialogDescription>
          {person
            ? "This erases everything below from your account and all your devices. It can’t be undone."
            : "This erases everything below from this browser. It can’t be undone."}
        </DialogDescription>
      </DialogHeader>
      <ul aria-label="What goes" className="divide-y divide-border border-y border-border text-sm">
        {going.map((line) => (
          <li key={line} className="py-2.5">{line}</li>
        ))}
      </ul>
      {connection?.isSaved && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={keepsKey}
            onChange={() => setKeepsKey(!keepsKey)}
            className="size-4 shrink-0 accent-foreground"
          />
          <span>
            Keep my Lunch Money key
            <span className="block text-xs text-muted-foreground">Nothing comes back until you import again</span>
          </span>
        </label>
      )}
      <p className="text-sm text-muted-foreground">
        {person && "Your sign-in stays. "}Nothing changes in Lunch Money or at your bank.
        {hasBanks && " Connected banks stay connected, and bring nothing back until you look over their accounts again in Settings."}
      </p>
      {problem && <p role="alert" className="text-sm font-medium text-destructive">{problem}</p>}
      <DialogFooter className="sm:justify-between">
        <Button variant="outline" onClick={onDownloadBackup} className="pointer-coarse:h-11">Download a backup</Button>
        <div className="flex gap-2 max-sm:*:flex-1">
          <Button variant="ghost" onClick={onCancel} disabled={isBusy} className="pointer-coarse:h-11">Cancel</Button>
          <Button variant="destructive" onClick={() => void erase()} disabled={isBusy || isSyncing || bankSync.isSyncing} className="pointer-coarse:h-11">
            {isBusy && <Loader2 aria-hidden className="animate-spin" />} Erase everything
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
