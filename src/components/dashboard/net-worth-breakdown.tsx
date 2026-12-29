"use client";

import type { AssetKind } from "@/types/budget";
import { UNLISTED, useDetailDialogs } from "@/components/dashboard/detail-dialogs";
import { Money } from "@/components/dashboard/money";
import { ASSET_KINDS, ASSET_KIND_ORDER, getAssets, getNetWorth, getTotalOwned, getUnlisted } from "@/lib/assets";
import { useBudget } from "@/lib/budget-context";
import { getTotalOwed } from "@/lib/debt";
import { getCategoryPalette, getGradientEnd } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import { formatWholeMoney } from "@/lib/utils";

interface Part {
  id: AssetKind | typeof UNLISTED;
  label: string;
  /** Null for money nobody has said more about. */
  color: string | null;
  amount: number;
}

/** What today's net worth is made of: what you own by kind, over what you owe. */
export function NetWorthBreakdown() {
  const { state } = useBudget();
  const { openAsset } = useDetailDialogs();
  const { designLanguage } = useDesignLanguage();
  const assets = getAssets(state);
  const owned = getTotalOwned(state);
  const owed = getTotalOwed(state);
  const unlisted = getUnlisted(state);

  // Kinds keep the palette's own order, which was checked for neighbours.
  const palette = getCategoryPalette(designLanguage);
  const parts: Part[] = ASSET_KIND_ORDER.map((kind, index) => ({
    id: kind,
    label: ASSET_KINDS[kind].label,
    color: palette[index],
    amount: assets.reduce((sum, asset) => sum + (asset.kind === kind ? asset.value : 0), 0),
  }));
  parts.push({ id: UNLISTED, label: "Not listed yet", color: null, amount: unlisted });
  const shown = parts.filter((part) => part.amount > 0);
  const scale = Math.max(shown.reduce((sum, part) => sum + part.amount, 0), owed);

  return (
    <section aria-label="Net worth today" className="bg-card p-4 sm:p-6 lg:col-span-2">
      <header className="flex items-baseline justify-between gap-4">
        <h2 className="text-base font-semibold">Net worth today</h2>
        <Money whole value={getNetWorth(state)} className="text-xl font-semibold tabular-nums tracking-tight" />
      </header>

      {scale > 0 && (
        <div aria-hidden="true" className="mt-4 space-y-1.5">
          <div className="flex h-6 gap-[3px]">
            {shown.map((part) => (
              <span
                key={part.id}
                className="min-w-[2px] rounded-md"
                style={{
                  width: `${(part.amount / scale) * 100}%`,
                  background: part.color
                    ? `linear-gradient(90deg, ${part.color}, ${getGradientEnd(part.color)})`
                    : "var(--track)",
                }}
              />
            ))}
          </div>
          {owed > 0 && (
            <div className="h-2 min-w-[2px] rounded-full bg-negative" style={{ width: `${(owed / scale) * 100}%` }} />
          )}
        </div>
      )}

      <ul className="-mx-2.5 mt-4 grid grid-cols-2 gap-y-1 sm:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
        {shown.map((part) => (
          <BreakdownFigure
            key={part.id}
            label={part.label}
            swatch={
              part.color
                ? `linear-gradient(135deg, ${part.color}, ${getGradientEnd(part.color)})`
                : "var(--track)"
            }
            amount={formatWholeMoney(part.amount)}
          />
        ))}
        {owed > 0 && (
          <BreakdownFigure label="Debts" swatch="var(--negative)" amount={`−${formatWholeMoney(owed)}`} />
        )}
      </ul>

      <button
        type="button"
        onClick={() => openAsset()}
        className="mt-2 h-9 rounded-md text-sm font-medium underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
      >
        Add asset
      </button>
      <p className="sr-only">You own {formatWholeMoney(owned)} in total.</p>
    </section>
  );
}

function BreakdownFigure({ label, swatch, amount }: { label: string; swatch: string; amount: string }) {
  return (
    <li className="min-w-0 px-2.5 py-1.5">
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: swatch }} />
        <span className="truncate">{label}</span>
      </span>
      <span className="mt-0.5 block pl-[1.125rem] font-semibold tabular-nums tracking-tight">{amount}</span>
    </li>
  );
}
