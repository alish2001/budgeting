"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Trash2 } from "lucide-react";
import { useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import type { DebtDetails, FromPay, PayDetails } from "@/types/budget";
import { useBudget } from "@/lib/budget-context";
import { getCategoriesInTreeOrder, getCategoryPathLabel } from "@/lib/budget-plan";
import { getMonthlyPay } from "@/lib/pay";
import { isCalculation, parseAmount } from "@/lib/money-input";
import { usePeriod } from "@/lib/url-state";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Which row is open. One at a time, across the whole plan.
// ---------------------------------------------------------------------------

interface EditingState {
  editingId: string | null;
  setEditingId: React.Dispatch<React.SetStateAction<string | null>>;
}

const EditingContext = createContext<EditingState | null>(null);
export const EditingProvider = EditingContext.Provider;

function useEditing(): EditingState {
  const context = useContext(EditingContext);
  if (!context) throw new Error("Ledger rows must be inside an EditingProvider");
  return context;
}

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * Opens and closes height so neighbours are pushed along smoothly. This is a
 * layout animation on purpose: transforms would leave the panel edge jumping.
 */
export function Reveal({ children, className }: { children: React.ReactNode; className?: string }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      initial={{ height: 0, opacity: 0, overflow: "hidden" }}
      animate={{ height: "auto", opacity: 1, transitionEnd: { overflow: "visible" } }}
      exit={{ height: 0, opacity: 0, overflow: "hidden" }}
      transition={{ duration: reduceMotion ? 0 : 0.22, ease: EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Row
// ---------------------------------------------------------------------------

export interface LedgerItem {
  id: string;
  label: string;
  amount: number;
  /** Undefined for income, null for unassigned. */
  categoryId?: string | null;
  pay?: PayDetails;
  fromPay?: FromPay;
  debt?: DebtDetails;
}

interface LedgerRowProps {
  item: LedgerItem;
  color: string;
  /** Share of the largest item in the list, 0–1. Drives the bar behind. */
  weight: number;
}

export function LedgerRow({ item, color, weight }: LedgerRowProps) {
  const { editingId } = useEditing();
  const isEditing = editingId === item.id;

  return (
    // Both states ease their height at once, so the row grows into the editor
    // and back instead of swapping.
    <AnimatePresence initial={false}>
      {isEditing ? (
        <Reveal key="editor">
          <RowEditor item={item} color={color} />
        </Reveal>
      ) : (
        <Reveal key="summary">
          {item.categoryId === undefined ? (
            <RowSummary item={item} color={color} weight={weight} />
          ) : (
            <SortableRow item={item} color={color} weight={weight} />
          )}
        </Reveal>
      )}
    </AnimatePresence>
  );
}

function SortableRow(props: LedgerRowProps) {
  const { item } = props;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.id, data: { type: "item" } });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.35 : 1,
      }}
    >
      <RowSummary
        {...props}
        handle={
          <button
            type="button"
            aria-label={`Drag ${item.label}`}
            className="absolute -left-5 top-1/2 flex h-8 w-5 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded text-muted-foreground opacity-0 outline-none transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/row:opacity-100 active:cursor-grabbing pointer-coarse:hidden"
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-3.5" />
          </button>
        }
      />
    </div>
  );
}

function RowSummary({
  item,
  color,
  weight,
  handle,
}: LedgerRowProps & { handle?: React.ReactNode }) {
  const { setEditingId } = useEditing();
  const { removeBudgetItem, removeIncomeItem } = useBudget();
  const period = usePeriod();
  const { openPay, openDebt } = useDetailDialogs();
  // Salaries and what comes out of them are worked out, so they open as a form.
  // So is a payment made of interest and extras.
  const salaryId = item.pay ? item.id : item.fromPay?.incomeId;
  const multiplier = period === "year" ? 12 : 1;
  const shown = item.amount * (period === "year" ? 12 : 1);

  const payDetail = item.pay && describePay(item.pay, multiplier);

  const remove = () => {
    if (item.categoryId === undefined) removeIncomeItem(item.id);
    else removeBudgetItem(item.id);
  };

  return (
    <div className="group/row relative">
      {handle}
      <button
        type="button"
        data-row=""
        data-row-id={item.id}
        data-tour={item.categoryId ? "row" : undefined}
        onClick={() => {
          if (salaryId) openPay(salaryId);
          else if (item.debt?.repayment?.kind === "interest") openDebt(item.id);
          else setEditingId(item.id);
        }}
        onKeyDown={(event) => {
          if (event.key === "Backspace" || event.key === "Delete") {
            event.preventDefault();
            moveRowFocus(event.currentTarget, 1);
            remove();
          }
        }}
        aria-label={`Edit ${item.label}: ${formatMoney(shown)} a ${period}`}
        className="relative flex min-h-10 w-full items-center justify-between gap-4 overflow-hidden rounded-lg px-2.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-12"
      >
        <motion.span
          aria-hidden="true"
          className="absolute inset-y-1 left-0 w-full rounded-md"
          style={{ backgroundColor: color, opacity: 0.11, originX: 0 }}
          initial={false}
          animate={{ scaleX: weight }}
          transition={{ type: "spring", stiffness: 300, damping: 34 }}
        />
        <span className={cn("relative min-w-0", payDetail && "py-2")}>
          <span className="block truncate">{item.label}</span>
          {payDetail && (
            <span className="block truncate text-xs text-muted-foreground">{payDetail}</span>
          )}
        </span>
        <span className="relative shrink-0 font-medium tabular-nums">{formatMoney(shown)}</span>
      </button>
    </div>
  );
}

/** How a salary's amount is made up, when it's more than take-home. */
function describePay(pay: PayDetails, multiplier: number): string {
  const { takeHome, ownRrsp, employerRrsp } = getMonthlyPay(pay);
  const rrsp = ownRrsp + employerRrsp;
  return rrsp > 0
    ? `${formatWholeMoney(takeHome * multiplier)} take-home + ${formatWholeMoney(rrsp * multiplier)} RRSP`
    : `Take-home from ${formatWholeMoney(pay.gross)} a year`;
}

/** Move focus among rows and add fields, in reading order. */
export function moveRowFocus(from: Element, step: 1 | -1): boolean {
  const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-row]"));
  const next = rows[rows.indexOf(from as HTMLElement) + step];
  next?.focus();
  return next !== undefined;
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

/** A round number comfortably above the amount, so there's room to drag. */
function sliderMax(amount: number): number {
  const goal = Math.max(200, amount * 2);
  const magnitude = 10 ** Math.floor(Math.log10(goal));
  return Math.ceil(goal / magnitude) * magnitude;
}

function RowEditor({ item, color }: { item: LedgerItem; color: string }) {
  const { openPay } = useDetailDialogs();
  const { setEditingId } = useEditing();
  const {
    state,
    updateBudgetItem,
    updateIncomeItem,
    removeBudgetItem,
    removeIncomeItem,
    moveBudgetItem,
  } = useBudget();
  const containerRef = useRef<HTMLDivElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<number | undefined>(undefined);
  const isPresent = useIsPresent();
  const [wasPresent, setWasPresent] = useState(true);
  const [original, setOriginal] = useState(item);
  const [label, setLabel] = useState(item.label);
  const [amountText, setAmountText] = useState(String(item.amount));
  const [max, setMax] = useState(() => sliderMax(item.amount));
  // Everything changed while this editor is open undoes as one step.
  const [coalesceKey, setCoalesceKey] = useState(() => `edit:${item.id}:${Date.now()}`);

  // Reopened before it finished closing: start over from the saved values.
  if (isPresent !== wasPresent) {
    setWasPresent(isPresent);
    if (isPresent) {
      setOriginal(item);
      setLabel(item.label);
      setAmountText(String(item.amount));
      setMax(sliderMax(item.amount));
      setCoalesceKey((key) => `${key}+`);
    }
  }

  const isIncome = item.categoryId === undefined;
  const amount = parseAmount(amountText);

  const commit = (nextLabel: string, nextAmount: number) => {
    const update = isIncome ? updateIncomeItem : updateBudgetItem;
    update(item.id, nextLabel.trim() || original.label, nextAmount, coalesceKey);
  };

  useEffect(() => {
    if (!isPresent) return;
    window.clearTimeout(returnFocusRef.current);
    amountRef.current?.focus({ preventScroll: true });
    amountRef.current?.select();
  }, [isPresent]);

  // Close on an outside click rather than on blur: blur fires on pointer-down,
  // which would move the click's target out from under the pointer.
  // Not while closing, or the click that reopens the row would shut it again.
  useEffect(() => {
    if (!isPresent) return;
    const handleClick = (event: MouseEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setEditingId((current) => (current === item.id ? null : current));
      }
    };
    document.addEventListener("click", handleClick);
    return () => document.removeEventListener("click", handleClick);
  }, [isPresent, item.id, setEditingId]);

  const close = () => {
    setEditingId(null);
    returnFocusRef.current = window.setTimeout(() => {
      document.querySelector<HTMLElement>(`[data-row-id="${item.id}"]`)?.focus();
    }, 0);
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (item.label !== original.label || item.amount !== original.amount) {
        commit(original.label, original.amount);
      }
      close();
    }
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      if (amount !== null) close();
      else amountRef.current?.focus();
    }
  };

  const fieldClass =
    "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base outline-none transition-shadow focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 md:text-sm pointer-coarse:h-11";

  return (
    <div
      ref={containerRef}
      onKeyDown={handleKeyDown}
      className="my-1 rounded-xl border border-border bg-muted/50 p-3"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)] gap-2">
        <label>
          <span className="mb-1 block text-xs text-muted-foreground">Name</span>
          <input
            name="item-name"
            value={label}
            autoComplete="off"
            onChange={(event) => {
              setLabel(event.target.value);
              if (event.target.value.trim()) commit(event.target.value, item.amount);
            }}
            className={fieldClass}
          />
        </label>
        <label>
          <span className="mb-1 block text-xs text-muted-foreground">Per month</span>
          <input
            ref={amountRef}
            name="item-amount"
            value={amountText}
            autoComplete="off"
            inputMode="decimal"
            aria-invalid={amount === null}
            onChange={(event) => {
              setAmountText(event.target.value);
              const parsed = parseAmount(event.target.value);
              if (parsed !== null) {
                commit(label, parsed);
                if (parsed > max) setMax(sliderMax(parsed));
              }
            }}
            className={cn(fieldClass, "text-right font-medium tabular-nums aria-invalid:border-negative")}
          />
        </label>
      </div>

      <div className="flex items-center gap-3 pt-1">
        <Slider
          value={[Math.min(item.amount, max)]}
          min={0}
          max={max}
          step={max > 5000 ? 25 : max > 1000 ? 10 : 5}
          onValueChange={([value]) => {
            setAmountText(String(value));
            commit(label, value);
          }}
          aria-label={`${item.label} amount`}
          style={{ "--slider-color": color } as React.CSSProperties}
        />
        {isCalculation(amountText) && amount !== null && (
          <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground" aria-live="polite">
            = {formatMoney(amount)}
          </span>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 pt-1">
        {isIncome ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-8 px-0 text-xs font-normal text-muted-foreground hover:text-foreground pointer-coarse:h-11"
            onClick={() => {
              setEditingId(null);
              openPay(item.id);
            }}
          >
            Enter before tax instead
          </Button>
        ) : (
          <select
            aria-label={`Move ${item.label}`}
            value={item.categoryId ?? ""}
            onChange={(event) => {
              setEditingId(null);
              moveBudgetItem(item.id, event.target.value || null);
            }}
            className="h-8 min-w-0 max-w-44 truncate rounded-md border border-input bg-background px-2 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-xs pointer-coarse:h-11"
          >
            {getCategoriesInTreeOrder(state).map(({ category }) => (
              <option key={category.id} value={category.id}>
                {getCategoryPathLabel(state, category.id)}
              </option>
            ))}
            <option value="">Unassigned</option>
          </select>
        )}
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove ${item.label}`}
            className="text-muted-foreground hover:text-negative pointer-coarse:size-11"
            onClick={() => {
              setEditingId(null);
              if (isIncome) removeIncomeItem(item.id);
              else removeBudgetItem(item.id);
            }}
          >
            <Trash2 />
          </Button>
          <Button type="button" size="sm" className="pointer-coarse:h-11 pointer-coarse:px-5" onClick={close}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}
