"use client";

import { useState } from "react";
import type { AssetKind } from "@/types/budget";
import { UNLISTED } from "@/components/dashboard/detail-dialogs";
import { SelectField, SHEET_CLASS, TextField } from "@/components/dashboard/form-fields";
import { HistoryButton, HistoryDialog } from "@/components/dashboard/history-dialog";
import type { PastStart } from "@/components/rewind/past-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ASSET_KINDS,
  ASSET_KIND_ORDER,
  getUnlisted,
  getUsualRate,
  guessAssetKind,
  isAssetKind,
  toHolding,
} from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { parseAmount } from "@/lib/money-input";
import { DEFAULT_ANNUAL_INFLATION, MAX_ANNUAL_RATE, projectNetWorth } from "@/lib/projection";
import { formatWholeMoney } from "@/lib/utils";

interface AssetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The asset to change, `UNLISTED` to name what isn't listed yet, or null to add one. */
  assetId: string | null;
}

/** Something you own, what it's worth, and how that changes. */
export function AssetDialog({ open, onOpenChange, assetId }: AssetDialogProps) {
  const title =
    assetId === null ? "Add an asset" : assetId === UNLISTED ? "What is this money in?" : "Asset";
  const { state, updateSettings } = useBudget();
  const [history, setHistory] = useState<AssetHistory | null>(null);
  if (history) {
    return (
      <HistoryDialog
        start={history.start}
        onClose={() => {
          setHistory(null);
          onOpenChange(false);
        }}
        onSaved={() => history.counted > 0 && updateSettings({ currentNetWorth: getUnlisted(state) - history.counted })}
      />
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={SHEET_CLASS}>
        <DialogHeader className="text-left">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="group-data-[keyboard=open]/dialog:sr-only">
            {assetId === UNLISTED
              ? "Name it, or list part of it and leave the rest for later."
              : "An account, a home, a car: anything you own that’s worth something."}
          </DialogDescription>
        </DialogHeader>
        <AssetForm assetId={assetId} onClose={() => onOpenChange(false)} onHistory={setHistory} />
      </DialogContent>
    </Dialog>
  );
}

interface AssetHistory {
  start: PastStart;
  /** How much of it was in the net worth typed in earlier, and now has a name. */
  counted: number;
}

/** What Rewind's form calls them. Accounts and cash have no day they were bought. */
const HISTORY_KINDS = { home: "property", vehicle: "vehicle", other: "other", invested: "stock" } as const;

const PREVIEW_YEARS = 10;

/** Accepts "-15" and "−15%", since cars lose value. */
function parseRate(text: string): number | null {
  const isNegative = /^\s*[-−]/.test(text);
  const parsed = parseAmount(text.replace(/^\s*[-−]/, "").replace(/%\s*$/, ""));
  return parsed === null ? null : isNegative ? -parsed : parsed;
}

function AssetForm({ assetId, onClose, onHistory }: {
  assetId: string | null;
  onClose: () => void;
  onHistory: (history: AssetHistory) => void;
}) {
  const { state, setAsset, removeAsset, updateSettings } = useBudget();
  const { settings } = state;
  const editing = settings.assets?.find((asset) => asset.id === assetId);
  const unlisted = getUnlisted(state);
  const isSorting = assetId === UNLISTED;

  const [label, setLabel] = useState(editing?.label ?? "");
  const [valueText, setValueText] = useState(() =>
    editing ? String(editing.value) : isSorting ? String(unlisted) : "",
  );
  // Until they're chosen by hand, the name decides the kind, and the kind the rate.
  const [chosenKind, setChosenKind] = useState<AssetKind | null>(editing?.kind ?? null);
  const [rateText, setRateText] = useState<string | null>(
    editing?.annualRate === undefined ? null : String(editing.annualRate),
  );
  const [isCounted, setIsCounted] = useState(true);

  const kind = chosenKind ?? guessAssetKind(label) ?? "cash";
  const usualRate = getUsualRate(kind, settings);
  const value = parseAmount(valueText);
  const rate = rateText === null || rateText.trim() === "" ? usualRate : parseRate(rateText);
  const isRateValid = rate !== null && rate >= -100 && rate <= MAX_ANNUAL_RATE;
  const isReady = label.trim() !== "" && value !== null && value > 0 && isRateValid;
  // More than the figure typed in earlier can't have been part of it.
  const canBeCounted = !editing && value !== null && value > 0 && value <= unlisted;

  const save = () => {
    if (!isReady) return;
    setAsset(
      editing?.id ?? null,
      { label: label.trim(), kind, value, ...(rate === usualRate ? {} : { annualRate: rate }) },
      canBeCounted && isCounted,
    );
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!isReady) return;
    save();
    onClose();
  };

  const historyKind = kind in HISTORY_KINDS ? HISTORY_KINDS[kind as keyof typeof HISTORY_KINDS] : null;
  const isShares = historyKind === "stock";
  const openHistory = () => {
    if (editing) {
      const isChanged = label.trim() !== editing.label || value !== editing.value || kind !== editing.kind || (rate === usualRate ? undefined : rate) !== editing.annualRate;
      if (isChanged) save();
      return onHistory({ start: { appId: editing.id }, counted: 0 });
    }
    onHistory({
      start: { draft: { kind: historyKind!, name: label.trim(), worthNow: value ? String(value) : "" } },
      counted: !isShares && canBeCounted && isCounted ? value : 0,
    });
  };

  const remove = () => {
    if (editing) removeAsset(editing.id);
    else updateSettings({ currentNetWorth: 0 });
    onClose();
  };

  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Name" value={label} onChange={setLabel} placeholder="TFSA" autoFocus />
        <TextField
          label="Worth today"
          value={valueText}
          onChange={setValueText}
          placeholder="15,000"
          inputMode="decimal"
          aria-invalid={valueText !== "" && (value === null || value <= 0)}
          className="tabular-nums"
        />
        <SelectField
          label="Type"
          value={kind}
          onChange={(next) => {
            if (!isAssetKind(next)) return;
            setChosenKind(next);
            setRateText(null);
          }}
        >
          {ASSET_KIND_ORDER.map((option) => (
            <option key={option} value={option}>
              {ASSET_KINDS[option].label} ({ASSET_KINDS[option].examples})
            </option>
          ))}
        </SelectField>
        <TextField
          label={rate !== null && rate < 0 ? "Loses value" : "Grows"}
          unit="% a year"
          value={rateText ?? String(usualRate)}
          onChange={setRateText}
          // The decimal keypad on phones has no minus sign.
          inputMode={kind === "vehicle" || (rate !== null && rate < 0) ? "text" : "decimal"}
          aria-invalid={!isRateValid}
          className="pr-20 tabular-nums"
        />
      </div>

      {canBeCounted && (
        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 text-sm">
          <span className="text-muted-foreground">
            {isSorting
              ? `Take it out of the ${formatWholeMoney(unlisted)} not listed yet`
              : `Already part of the ${formatWholeMoney(unlisted)} you entered`}
          </span>
          <input
            type="checkbox"
            checked={isCounted}
            onChange={(event) => setIsCounted(event.target.checked)}
            className="size-5 shrink-0 accent-foreground"
          />
        </label>
      )}

      {value !== null && value > 0 && isRateValid && (
        <GrowthPreview value={value} rate={rate} kind={kind} />
      )}

      {historyKind && !(editing && isShares) && (
        <HistoryButton onClick={openHistory}>{isShares ? "Add shares by ticker instead" : "When you bought it, and its loan"}</HistoryButton>
      )}

      <div className="flex items-center justify-end gap-2">
        {assetId !== null && (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto text-muted-foreground hover:text-negative pointer-coarse:h-11"
            onClick={remove}
          >
            Remove
          </Button>
        )}
        <Button type="submit" disabled={!isReady} className="pointer-coarse:h-11">
          {editing ? "Save" : "Add asset"}
        </Button>
      </div>
    </form>
  );
}

const KIND_NOTES: Partial<Record<AssetKind, string>> = {
  retirement: "Counts toward net worth, but not as money you can spend today.",
  home: "If you owe on it, enter the full value here and add the mortgage as a debt.",
  vehicle: "If you owe on it, enter the full value here and add the loan as a debt.",
};

function GrowthPreview({ value, rate, kind }: { value: number; rate: number; kind: AssetKind }) {
  const { state } = useBudget();
  const months = PREVIEW_YEARS * 12;
  const later = projectNetWorth({
    start: 0,
    holdings: [toHolding({ kind, value, annualRate: rate }, state.settings)],
    monthly: 0,
    annualReturn: 0,
    annualInflation: state.settings.annualInflation ?? DEFAULT_ANNUAL_INFLATION,
    months,
  })[months];

  return (
    <div className="rounded-xl bg-muted p-4" aria-live="polite">
      <p className="text-xs text-muted-foreground">In {PREVIEW_YEARS} years, if you add nothing</p>
      <p className="mt-0.5 text-2xl font-semibold tracking-tight tabular-nums">{formatWholeMoney(later)}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        In today’s dollars. {KIND_NOTES[kind]}
      </p>
    </div>
  );
}
