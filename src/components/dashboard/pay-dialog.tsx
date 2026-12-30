"use client";

import { useId, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { ChevronDown } from "lucide-react";
import type { PayDetails, StockGrant } from "@/types/budget";
import { SelectField, SHEET_CLASS, TextField } from "@/components/dashboard/form-fields";
import { Reveal } from "@/components/dashboard/reveal";
import { Money } from "@/components/dashboard/money";
import { finishGrants, StockPay } from "@/components/dashboard/stock-pay";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useBudget } from "@/lib/budget-context";
import { getSortedIncomeItems } from "@/lib/budget-plan";
import { isRegionCode, REGIONS, TAX_YEAR, type RegionCode } from "@/lib/canada-tax";
import { toMonthKey } from "@/lib/lab";
import { parseAmount, parseYearlyAmount } from "@/lib/money-input";
import { getMonthlyPay, getRrspExcess, getYearlyPay, getYearlyRrsp, guessRegion } from "@/lib/pay";
import { countShares, getStockThisYear } from "@/lib/stock";
import { cn, formatMoney, formatPercent, formatWholeMoney } from "@/lib/utils";

interface PayDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The income item to change, or null to add one. */
  incomeId: string | null;
}

/** A salary before tax in, take-home and RRSP contributions out. */
export function PayDialog({ open, onOpenChange, incomeId }: PayDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={SHEET_CLASS}>
        <DialogHeader className="text-left">
          <DialogTitle>Pay before tax</DialogTitle>
          <DialogDescription className="group-data-[keyboard=open]/dialog:sr-only">
            Enter your salary and see what you take home. Canada only for now.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted with the dialog, so it always starts from the saved values. */}
        <PayForm incomeId={incomeId} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** "4" and "4%" are both 4; empty is 0. */
function parsePercent(text: string): number | null {
  if (!text.trim()) return 0;
  const value = parseAmount(text.replace(/%\s*$/, ""));
  return value !== null && value <= 100 ? value : null;
}

const ADD_NEW = "new";
const LOOKS_LIKE_SALARY = /salary|pay|wage|job|work/i;

function PayForm({ incomeId, onClose }: { incomeId: string | null; onClose: () => void }) {
  const { state, setSalary, removeIncomeItem } = useBudget();
  const editing = state.incomeItems.find((item) => item.id === incomeId);
  // Take-home typed in earlier would otherwise be counted twice.
  const replaceable = editing ? [] : getSortedIncomeItems(state).filter((item) => !item.pay);

  const [label, setLabel] = useState(editing?.label ?? "Salary");
  const [grossText, setGrossText] = useState(() =>
    editing?.pay ? formatWholeMoney(editing.pay.gross).replace("$", "") : "",
  );
  const [region, setRegion] = useState<RegionCode>(() => editing?.pay?.region ?? guessRegion());
  const [ownText, setOwnText] = useState(() => String(editing?.pay?.ownRrspPercent || ""));
  const [employerText, setEmployerText] = useState(() =>
    String(editing?.pay?.employerRrspPercent || ""),
  );
  const [replacing, setReplacing] = useState(
    () => replaceable.find((item) => LOOKS_LIKE_SALARY.test(item.label))?.id ?? ADD_NEW,
  );
  const [showsRrsp, setShowsRrsp] = useState(ownText !== "" || employerText !== "");
  const [grants, setGrants] = useState<StockGrant[]>(() => editing?.pay?.grants ?? []);
  const [showsStock, setShowsStock] = useState(grants.length > 0);
  const [showsDetails, setShowsDetails] = useState(false);

  const gross = parseYearlyAmount(grossText);
  const ownPercent = parsePercent(ownText);
  const employerPercent = parsePercent(employerText);
  const finished = finishGrants(grants);
  const listed = finished ?? grants.filter(({ shares }) => shares > 0);
  const pay: PayDetails | null =
    gross !== null && gross > 0 && ownPercent !== null && employerPercent !== null
      ? {
          country: "CA",
          region,
          gross,
          ownRrspPercent: ownPercent,
          employerRrspPercent: employerPercent,
          ...(listed.length > 0 && { grants: listed }),
        }
      : null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!pay || !finished) return;
    const id = editing?.id ?? (replacing === ADD_NEW ? null : replacing);
    setSalary(id, label.trim() || "Salary", pay);
    onClose();
  };

  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="Salary before tax"
          unit="a year"
          value={grossText}
          onChange={setGrossText}
          placeholder="85,000"
          inputMode="decimal"
          autoFocus
          aria-invalid={grossText !== "" && gross === null}
          className="font-medium tabular-nums"
        />
        <SelectField
          label="Province or territory"
          value={region}
          onChange={(value) => isRegionCode(value) && setRegion(value)}
        >
          {Object.entries(REGIONS).map(([code, { name }]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </SelectField>
      </div>

      <Disclosure
        label="RRSP"
        summary={
          pay && pay.ownRrspPercent + pay.employerRrspPercent > 0
            ? `You ${pay.ownRrspPercent}%, employer ${pay.employerRrspPercent}%`
            : "Add contributions and a match"
        }
        isOpen={showsRrsp}
        onToggle={() => setShowsRrsp((shows) => !shows)}
      >
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label="You put in"
            unit="% of pay"
            value={ownText}
            onChange={setOwnText}
            placeholder="0"
            inputMode="decimal"
            aria-invalid={ownPercent === null}
            className="pr-20 tabular-nums"
          />
          <TextField
            label="Employer adds"
            unit="% of pay"
            value={employerText}
            onChange={setEmployerText}
            placeholder="0"
            inputMode="decimal"
            aria-invalid={employerPercent === null}
            className="pr-20 tabular-nums"
          />
        </div>
        <RrspNote pay={pay} />
      </Disclosure>

      <Disclosure
        label="Company stock"
        summary={
          listed.length > 1
            ? `${listed.length} grants`
            : listed.length === 1
              ? `${listed[0].name.trim() || "Company stock"}, ${countShares(listed[0].shares)}`
              : "Add RSUs that vest over time"
        }
        isOpen={showsStock}
        onToggle={() => setShowsStock((shows) => !shows)}
      >
        <StockPay grants={grants} pay={pay} onChange={setGrants} />
      </Disclosure>

      {pay && (
        <Result
          pay={pay}
          showsDetails={showsDetails}
          onToggleDetails={() => setShowsDetails((shows) => !shows)}
        />
      )}

      <div className="grid grid-cols-2 gap-3">
        <TextField label="Name" value={label} onChange={setLabel} placeholder="Salary" />
        {replaceable.length > 0 && (
          <SelectField label="In your plan" value={replacing} onChange={setReplacing}>
            {replaceable.map((item) => (
              <option key={item.id} value={item.id}>
                Replaces {item.label} ({formatMoney(item.amount)})
              </option>
            ))}
            <option value={ADD_NEW}>Adds to your income</option>
          </SelectField>
        )}
      </div>

      <div className="flex items-center justify-end gap-2">
        {editing && (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto text-muted-foreground hover:text-negative pointer-coarse:h-11"
            onClick={() => {
              removeIncomeItem(editing.id);
              onClose();
            }}
          >
            Remove
          </Button>
        )}
        <Button type="submit" disabled={!pay || !finished} className="pointer-coarse:h-11">
          {editing ? "Save" : "Add to plan"}
        </Button>
      </div>
    </form>
  );
}

function RrspNote({ pay }: { pay: PayDetails | null }) {
  const excess = pay ? getRrspExcess(pay) : 0;
  return (
    <p className={cn("mt-2 text-xs", excess > 0 ? "text-negative" : "text-muted-foreground")}>
      {excess > 0
        ? `That’s about ${formatWholeMoney(excess)} a year more than this salary makes room for. Check your RRSP limit before contributing.`
        : "Both count as savings in your plan. Your part comes out before tax."}
    </p>
  );
}

function Result({
  pay,
  showsDetails,
  onToggleDetails,
}: {
  pay: PayDetails;
  showsDetails: boolean;
  onToggleDetails: () => void;
}) {
  const monthly = getMonthlyPay(pay);
  const yearly = getYearlyPay(pay);
  const rrsp = getYearlyRrsp(pay);
  const stock = getStockThisYear(pay, toMonthKey(new Date()));
  const isQuebec = pay.region === "QC";
  const deductions = yearly.federalTax + yearly.regionalTax + yearly.pension + yearly.insurance;

  const lines = [
    { label: "Before tax", amount: pay.gross },
    { label: "Federal tax", amount: -yearly.federalTax },
    { label: `${REGIONS[pay.region].name} tax`, amount: -yearly.regionalTax },
    { label: isQuebec ? "QPP" : "CPP", amount: -yearly.pension },
    { label: isQuebec ? "EI and QPIP" : "EI", amount: -yearly.insurance },
    { label: "Your RRSP", amount: -rrsp.own },
  ].filter((line) => Math.abs(line.amount) >= 0.5);

  return (
    <section aria-label="Your pay" className="rounded-xl bg-muted p-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <p className="text-xs text-muted-foreground">You take home</p>
          <p className="mt-0.5 flex items-baseline gap-1.5">
            <Money whole value={monthly.takeHome} className="text-3xl font-semibold tabular-nums tracking-tight" />
            <span className="text-sm text-muted-foreground">a month</span>
          </p>
        </div>
        {monthly.ownRrsp + monthly.employerRrsp > 0 && (
          <div>
            <p className="text-xs text-muted-foreground">Into your RRSP</p>
            <p className="mt-0.5 flex items-baseline gap-1.5">
              <Money
                whole
                value={monthly.ownRrsp + monthly.employerRrsp}
                className="text-xl font-semibold tabular-nums tracking-tight text-positive"
              />
              <span className="text-sm text-muted-foreground">a month</span>
            </p>
          </div>
        )}
        {stock >= 0.5 && (
          <div>
            <p className="text-xs text-muted-foreground">Stock, after tax</p>
            <p className="mt-0.5 flex items-baseline gap-1.5">
              <Money whole value={stock} className="text-xl font-semibold tabular-nums tracking-tight text-positive" />
              <span className="text-sm text-muted-foreground">in the next year</span>
            </p>
          </div>
        )}
      </div>
      <button
        type="button"
        aria-expanded={showsDetails}
        onClick={onToggleDetails}
        className="-mx-2 mt-2 flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
      >
        {formatPercent((deductions / pay.gross) * 100)} goes to tax and deductions
        <ChevronDown
          aria-hidden="true"
          className={cn("size-4 transition-transform duration-150", showsDetails && "rotate-180")}
        />
      </button>
      <AnimatePresence initial={false}>
        {showsDetails && (
          <Reveal key="details">
            <dl className="space-y-1.5 pt-1 text-sm">
              {lines.map((line) => (
                <DetailLine key={line.label} {...line} />
              ))}
              <div className="border-t border-border pt-1.5">
                <DetailLine label="Take-home a year" amount={yearly.takeHome} isStrong />
              </div>
              {rrsp.employer > 0 && (
                <DetailLine label="Employer’s RRSP match, on top" amount={rrsp.employer} />
              )}
            </dl>
            <p className="pt-3 text-xs text-muted-foreground">
              An estimate with {TAX_YEAR} rates and basic credits, averaged over the year.{" "}
              {isQuebec ? "QPP" : "CPP"} and EI stop once you reach the yearly maximum, so early
              paycheques can be smaller and later ones bigger.
            </p>
          </Reveal>
        )}
      </AnimatePresence>
    </section>
  );
}

function DetailLine({ label, amount, isStrong }: { label: string; amount: number; isStrong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-4", isStrong ? "font-medium" : "text-muted-foreground")}>
      <dt>{label}</dt>
      <dd className="tabular-nums text-foreground">
        {amount < 0 ? `−${formatWholeMoney(-amount)}` : formatWholeMoney(amount)}
      </dd>
    </div>
  );
}

function Disclosure({
  label,
  summary,
  isOpen,
  onToggle,
  children,
}: {
  label: string;
  summary: string;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="rounded-xl border border-border px-3">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={onToggle}
        className="-mx-1 flex min-h-11 w-[calc(100%+0.5rem)] items-center gap-3 rounded-lg px-1 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="font-medium">{label}</span>
        <span className="min-w-0 flex-1 truncate text-right text-muted-foreground">{summary}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-150", isOpen && "rotate-180")}
        />
      </button>
      <div id={id}>
        <AnimatePresence initial={false}>
          {isOpen && (
            <Reveal key="content">
              <div className="pb-3 pt-1">{children}</div>
            </Reveal>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
