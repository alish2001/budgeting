"use client";

import { AnimatePresence } from "framer-motion";
import { ChevronRight, Gem, Plus } from "lucide-react";
import { UNLISTED, useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Reveal } from "@/components/dashboard/reveal";
import { Money } from "@/components/dashboard/money";
import {
  ASSET_KINDS,
  getAssets,
  getNetWorth,
  getTotalOwned,
  getUnlisted,
  getUsualRate,
} from "@/lib/assets";
import {
  COLUMNS_CLASS,
  Figures,
  GUTTER_CLASS,
  PlanSection,
} from "@/components/dashboard/plan-section";
import { useBudget } from "@/lib/budget-context";
import { getDebts } from "@/lib/debt";
import { setDashboardView } from "@/lib/url-state";
import { cn, formatWholeMoney, formatPercent } from "@/lib/utils";

/** What you own, and with debts taken off, what you're worth. */
export function AssetSection() {
  const { state } = useBudget();
  const total = getTotalOwned(state);
  const { openAsset } = useDetailDialogs();
  const unlisted = getUnlisted(state);
  const hasDebts = getDebts(state).length > 0;

  const rows = getAssets(state).map((asset) => {
    const rate = asset.annualRate ?? getUsualRate(asset.kind, state.settings);
    const change =
      rate === 0 ? "Holds its value" : `${rate > 0 ? "+" : "−"}${Math.abs(rate)}% a year`;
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
    <PlanSection Icon={Gem} id="assets" name="Assets" color="var(--positive)" total={total}>
      <div className="divide-y divide-border/60">
        <AnimatePresence initial={false}>
          {rows.map((row) => (
            <Reveal key={row.id}>
              <button
                type="button"
                data-row=""
                data-asset={row.id}
                onClick={() => openAsset(row.id)}
                aria-label={`Edit asset ${row.label}: ${formatWholeMoney(row.value)}. ${row.detail}`}
                className={cn(
                  "min-h-13 w-full py-1.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  GUTTER_CLASS,
                  COLUMNS_CLASS,
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate">{row.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{row.detail}</span>
                </span>
                <Figures
                  bar={total > 0 ? row.value / total : 0}
                  color="var(--positive)"
                  percent={total > 0 ? formatPercent((Math.max(row.value, 0) / total) * 100) : ""}
                >
                  {formatWholeMoney(row.value)}
                </Figures>
              </button>
            </Reveal>
          ))}
        </AnimatePresence>
        <button
          type="button"
          onClick={() => openAsset()}
          className="flex h-11 w-full items-center gap-3 pl-[calc(var(--gutter)-1.75rem)] pr-2.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-12"
        >
          <Plus className="size-4" aria-hidden="true" />
          Add asset
        </button>
      </div>
      <div>
        <button
          type="button"
          onClick={() => setDashboardView("future")}
          className="flex min-h-12 w-full items-center gap-2 border-t border-border pl-(--gutter) pr-5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex-1">
            Net worth{hasDebts && <span className="text-muted-foreground"> after debts</span>}
          </span>
          <Money whole value={getNetWorth(state)} className="font-semibold tabular-nums" />
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
        </button>
      </div>
    </PlanSection>
  );
}
