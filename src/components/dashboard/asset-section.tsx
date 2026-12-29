"use client";

import { AnimatePresence } from "framer-motion";
import { ChevronRight, Plus } from "lucide-react";
import { UNLISTED, useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Reveal } from "@/components/dashboard/ledger-row";
import { Money } from "@/components/dashboard/money";
import {
  ASSET_KINDS,
  getAssets,
  getNetWorth,
  getTotalOwned,
  getUnlisted,
  getUsualRate,
} from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { getDebts } from "@/lib/debt";
import { setDashboardView } from "@/lib/url-state";
import { formatWholeMoney } from "@/lib/utils";

/** What you own, and with debts taken off, what you're worth. */
export function AssetSection() {
  const { state } = useBudget();
  const { openAsset } = useDetailDialogs();
  const unlisted = getUnlisted(state);
  const hasDebts = getDebts(state).length > 0;

  const rows = getAssets(state).map((asset) => {
    const rate = asset.annualRate ?? getUsualRate(asset.kind, state.settings);
    const change = rate === 0 ? "Holds its value" : `${rate > 0 ? "+" : "−"}${Math.abs(rate)}% a year`;
    return {
      id: asset.id,
      label: asset.label,
      detail: `${ASSET_KINDS[asset.kind].label} · ${change}`,
      value: asset.value,
    };
  });
  if (unlisted !== 0) {
    rows.push({
      id: UNLISTED,
      label: "Not listed yet",
      detail: "The rest of the net worth you entered",
      value: unlisted,
    });
  }

  return (
    <section aria-label="Assets" className="flex min-w-0 flex-col bg-card p-4 sm:p-6">
      <header className="flex min-h-8 items-center gap-2 pb-4">
        <span className="size-2.5 shrink-0 rounded-full border-2 border-positive" aria-hidden="true" />
        <h2 className="flex-1 truncate text-base font-semibold">Assets</h2>
        <Money value={getTotalOwned(state)} className="text-xl font-semibold tabular-nums tracking-tight" />
      </header>
      <AnimatePresence initial={false}>
        {rows.map((row) => (
          <Reveal key={row.id}>
            <button
              type="button"
              data-row=""
              onClick={() => openAsset(row.id)}
              aria-label={`Edit asset ${row.label}: ${formatWholeMoney(row.value)}. ${row.detail}`}
              className="flex min-h-13 w-full items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="min-w-0">
                <span className="block truncate">{row.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{row.detail}</span>
              </span>
              <span className="shrink-0 font-medium tabular-nums">{formatWholeMoney(row.value)}</span>
            </button>
          </Reveal>
        ))}
      </AnimatePresence>
      <button
        type="button"
        onClick={() => openAsset()}
        className="flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-12"
      >
        <Plus className="size-4" aria-hidden="true" />
        Add asset
      </button>
      <div className="mt-3 border-t border-border pt-1">
        <button
          type="button"
          onClick={() => setDashboardView("future")}
          className="flex min-h-12 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex-1">
            Net worth{hasDebts && <span className="text-muted-foreground"> after debts</span>}
          </span>
          <Money whole value={getNetWorth(state)} className="font-semibold tabular-nums" />
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
