"use client";

import { useState } from "react";
import type { PastPurchase } from "@/backend/queries";
import { Segmented } from "@/components/dashboard/segmented";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseAmount } from "@/lib/money-input";

type Kind = PastPurchase["kind"];

const KINDS: { value: Kind; label: string }[] = [
  { value: "property", label: "Home" }, { value: "vehicle", label: "Car" }, { value: "other", label: "Something else" },
];
const EXAMPLES: Record<Kind, { name: string; price: string }> = {
  property: { name: "Lake cabin", price: "210000" }, vehicle: { name: "Camper van", price: "42000" }, other: { name: "Cello", price: "6500" },
};

interface PurchaseDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  today: string;
  onAdd: (purchase: PastPurchase) => Promise<void>;
}

/** Something bought in the past. What it was worth on every day since gets worked out. */
export function PurchaseDialog({ isOpen, onOpenChange, today, onAdd }: PurchaseDialogProps) {
  const [kind, setKind] = useState<Kind>("vehicle");
  const [name, setName] = useState("");
  const [boughtOn, setBoughtOn] = useState(`${Number(today.slice(0, 4)) - 4}-06-01`);
  const [cost, setCost] = useState("");
  const [worthNow, setWorthNow] = useState("");
  const [isBorrowed, setIsBorrowed] = useState(false);
  const [loan, setLoan] = useState({ principal: "", annualRate: "", payment: "" });
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const price = parseAmount(cost);
    const now = worthNow.trim() ? parseAmount(worthNow) : null;
    const terms = isBorrowed
      ? { principal: parseAmount(loan.principal), annualRate: Number(loan.annualRate || 0), payment: parseAmount(loan.payment) }
      : null;
    if (!name.trim() || !price || (worthNow.trim() && now === null)) return setProblem("Give it a name and what it cost.");
    if (terms && (!terms.principal || !terms.payment || !(terms.annualRate >= 0 && terms.annualRate < 100))) {
      return setProblem("Fill in how much was borrowed, the interest and the payment.");
    }
    setIsBusy(true);
    setProblem("");
    try {
      await onAdd({
        kind, name: name.trim(), boughtOn, price, worthNow: now,
        loan: terms && { principal: terms.principal!, annualRate: terms.annualRate, payment: terms.payment! },
      });
      setName(""); setCost(""); setWorthNow(""); setIsBorrowed(false); setLoan({ principal: "", annualRate: "", payment: "" });
      onOpenChange(false);
    } catch {
      setProblem("That couldn’t be added. Check the date and amounts.");
    } finally {
      setIsBusy(false);
    }
  };

  const field = (id: string, label: string, value: string, onChange: (value: string) => void, props: React.ComponentProps<"input"> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} onChange={(event) => onChange(event.target.value)} {...props} />
    </div>
  );

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Something you bought</DialogTitle>
          <DialogDescription>Say when, and the years since fill themselves in.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Segmented label="Kind" value={kind} options={KINDS} onChange={setKind} className="w-full" />
          {field("bought-name", "What is it?", name, setName, { placeholder: EXAMPLES[kind].name, autoComplete: "off" })}
          <div className="grid grid-cols-2 gap-3">
            {field("bought-cost", "What it cost", cost, setCost, { placeholder: EXAMPLES[kind].price, inputMode: "decimal" })}
            {field("bought-on", "When", boughtOn, setBoughtOn, { type: "date", max: today, min: "1970-01-01", required: true })}
          </div>
          {field("bought-worth", "Worth today, if you know", worthNow, setWorthNow, { placeholder: "Leave empty to estimate", inputMode: "decimal" })}
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" checked={isBorrowed} onChange={(event) => setIsBorrowed(event.target.checked)} className="size-4 accent-foreground" />
            I borrowed money for it
          </label>
          {isBorrowed && (
            <div className="grid grid-cols-3 gap-3">
              {field("loan-amount", "Borrowed", loan.principal, (principal) => setLoan({ ...loan, principal }), { inputMode: "decimal" })}
              {field("loan-rate", "Interest %", loan.annualRate, (annualRate) => setLoan({ ...loan, annualRate }), { inputMode: "decimal" })}
              {field("loan-payment", "A month", loan.payment, (payment) => setLoan({ ...loan, payment }), { inputMode: "decimal" })}
            </div>
          )}
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          <Button type="submit" size="lg" disabled={isBusy} className="w-full">{isBusy ? "Working out the past" : "Add it"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
