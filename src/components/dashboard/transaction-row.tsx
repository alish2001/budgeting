"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { ArrowDownLeft, ArrowLeftRight, ChevronDown, CircleHelp, CircleSlash2, Trash2 } from "lucide-react";
import { CategoryGlyph } from "@/components/dashboard/category-icon";
import { Reveal } from "@/components/dashboard/reveal";
import { TargetSelect } from "@/components/dashboard/target-select";
import { Button } from "@/components/ui/button";
import { useBudget } from "@/lib/budget-context";
import { getCategoryById } from "@/lib/budget-plan";
import { formatDay } from "@/lib/days";
import { getUnassignedColor, resolveCategoryColor } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import type { Entry } from "@/lib/overview";
import {
  CATEGORY_SEPARATOR,
  createResolver,
  isTransferTarget,
  merchantKey,
  NOT_SPENDING,
  removeTransactions,
  sortTransaction,
  TRANSFER,
  transferWith,
  type SortScope,
  type Transaction,
} from "@/lib/spending";
import { findOtherSides, getOwnAccounts, linkTransactions, unlinkTransaction } from "@/lib/transfers";
import { cn, formatMoney } from "@/lib/utils";

const LINK_PREFIX = "link:";

/** A top-level category's color, or a quiet one without it. */
export function useColorOf(): (categoryId: string | null) => string {
  const { state } = useBudget();
  const { designLanguage } = useDesignLanguage();
  return (categoryId) => {
    const category = categoryId ? getCategoryById(state, categoryId) : undefined;
    return category
      ? resolveCategoryColor(category.colorToken, category.sortOrder, designLanguage)
      : getUnassignedColor(designLanguage);
  };
}

export function useSort() {
  const { state, spending, updateSpending } = useBudget();
  return (transaction: Transaction, target: string, scope: SortScope) =>
    updateSpending(
      sortTransaction(spending, state, transaction.id, target, scope),
      target === NOT_SPENDING
        ? `Left out ${transaction.label}`
        : isTransferTarget(target)
          ? `Marked ${transaction.label} as a transfer`
          : `Sorted ${transaction.label}`,
      { announce: true },
    );
}

/** What it was, where it belongs and what it cost. Opening it is how to change any of that. */
export function TransactionRow({ entry, showsDay = false }: { entry: Entry; showsDay?: boolean }) {
  const { spending, updateSpending } = useBudget();
  const [isOpen, setIsOpen] = useState(false);
  const [scope, setScope] = useState<SortScope>("merchant");
  const { transaction, title, amount, kind } = entry;
  const { label, category, link } = transaction;
  const isQuiet = kind === "transfer" || kind === "left-out";
  const isLinked = isOpen && link !== undefined && spending.transactions.some((other) => other.link === link && other.id !== transaction.id);

  return (
    <div data-transaction={transaction.id}>
      <div
        className={cn(
          "-mx-2 flex min-h-12 items-center gap-3 rounded-lg px-2 transition-colors hover:bg-muted/60",
          isOpen && "bg-muted/60",
        )}
      >
        <CategoryPill entry={entry} scope={scope} isOpen={isOpen} onOpen={() => setIsOpen(true)} />
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
          className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-md text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate", isQuiet && "text-muted-foreground")}>{title}</span>
            {showsDay && <span className="block text-xs text-muted-foreground">{formatDay(transaction.date)}</span>}
          </span>
          <span className="sr-only">{entry.path.join(", ") || "Not sorted yet"}</span>
          <span
            className={cn(
              "shrink-0 tabular-nums",
              isQuiet ? "text-muted-foreground" : "font-medium",
              !isQuiet && amount < 0 && "text-positive",
            )}
          >
            {amount < 0 ? `+${formatMoney(-amount)}` : formatMoney(amount)}
          </span>
        </button>
      </div>
      <AnimatePresence initial={false}>
        {isOpen && (
          <Reveal>
            <div className="pb-3 pl-11">
              {isLinked && <p className="pt-1 text-xs text-muted-foreground">Linked with its other side</p>}
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <label className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="shrink-0">Changes apply to</span>
                  <select
                    aria-label="What this applies to"
                    value={scope}
                    onChange={(event) => setScope(event.target.value as SortScope)}
                    className="h-9 min-w-0 flex-1 cursor-pointer truncate rounded-md bg-transparent text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-xs pointer-coarse:h-11"
                  >
                    <option value="merchant">Everything from “{merchantKey(label)}”</option>
                    {category && <option value="category">Everything in {category.split(CATEGORY_SEPARATOR).at(-1)}</option>}
                    <option value="one">Only this one</option>
                  </select>
                </label>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-negative pointer-coarse:size-11"
                  aria-label={`Remove ${label}`}
                  onClick={() =>
                    updateSpending(removeTransactions(spending, new Set([transaction.id])), `Removed ${label}`, { announce: true })
                  }
                >
                  <Trash2 />
                </Button>
              </div>
            </div>
          </Reveal>
        )}
      </AnimatePresence>
    </div>
  );
}

const KIND_ICONS = { transfer: ArrowLeftRight, in: ArrowDownLeft, "left-out": CircleSlash2 } as const;

/** The category's icon, which widens into its name. Once open, it's also the way to pick another. */
function CategoryPill({ entry, scope, isOpen, onOpen }: {
  entry: Entry;
  scope: SortScope;
  isOpen: boolean;
  onOpen: () => void;
}) {
  const { kind, path, icon, colorOf, transaction } = entry;
  const getColor = useColorOf();
  const Icon = kind === "transfer" || kind === "in" || kind === "left-out" ? KIND_ICONS[kind] : CircleHelp;
  const color = kind === "in" ? "var(--positive)" : icon ? getColor(colorOf) : "var(--muted-foreground)";
  const name = path.at(-1) ?? "Sort it";

  return (
    <span
      data-open={isOpen || undefined}
      className={cn(
        "group/pill relative flex h-8 max-w-[62%] shrink-0 items-center rounded-full has-focus-visible:ring-2 has-focus-visible:ring-ring",
        kind === "unsorted" && "border border-dashed border-muted-foreground/60",
      )}
      style={{ color, background: kind === "unsorted" ? undefined : `color-mix(in oklab, ${color} 18%, transparent)` }}
    >
      <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center [&_svg]:size-4">
        {icon ? <CategoryGlyph id={icon} /> : <Icon />}
      </span>
      <span
        aria-hidden="true"
        className="grid min-w-0 grid-cols-[0fr] transition-[grid-template-columns] duration-200 ease-out motion-reduce:transition-none group-data-open/pill:grid-cols-[1fr] pointer-fine:group-hover/pill:grid-cols-[1fr] pointer-fine:group-hover/pill:delay-75"
      >
        <span className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap text-xs font-medium text-foreground">
          <span className="truncate sm:hidden">{name}</span>
          <span className="truncate max-sm:hidden">{path.join(" › ") || name}</span>
          <ChevronDown className="mr-2.5 size-3.5 shrink-0 text-muted-foreground" />
        </span>
      </span>
      {isOpen ? (
        <EntryTarget transaction={transaction} scope={scope} />
      ) : (
        // The rest of the line does the same for a keyboard
        <button type="button" tabIndex={-1} aria-hidden="true" onClick={onOpen} className="absolute -inset-1.5 cursor-pointer" />
      )}
    </span>
  );
}

/** The device's own picker, lying unseen over the pill. */
function EntryTarget({ transaction: shown, scope }: { transaction: Transaction; scope: SortScope }) {
  const { state, spending, updateSpending } = useBudget();
  const sort = useSort();
  const box = useRef<HTMLSpanElement>(null);
  // A debt payment can be listed with only the part of it that counts.
  const transaction = useMemo(() => spending.transactions.find(({ id }) => id === shown.id) ?? shown, [spending, shown]);
  const { label, link, target } = transaction;
  const place = createResolver(state, spending)(target);
  const isTransfer = isTransferTarget(target);
  const partner = link ? spending.transactions.find((other) => other.link === link && other.id !== transaction.id) : undefined;
  const otherSides = useMemo(() => findOtherSides(spending, transaction), [spending, transaction]);
  const value = partner
    ? `${LINK_PREFIX}${partner.id}`
    : isTransfer || place === NOT_SPENDING
      ? // An account that's gone since leaves a plain transfer.
        getOwnAccounts(state).some(({ id }) => transferWith(id) === target) || !isTransfer ? target! : TRANSFER
      : (place?.itemId ?? place?.categoryId ?? "");

  // What was tapped has just turned into this
  useEffect(() => {
    if (document.activeElement === document.body) box.current?.querySelector("select")?.focus({ preventScroll: true });
  }, []);

  const describeSide = ({ id, date, label, account }: Transaction) => ({
    value: `${LINK_PREFIX}${id}`,
    label: [formatDay(date), label, account && spending.accounts?.[account]].filter(Boolean).join(" · "),
  });

  const choose = (next: string) => {
    if (next.startsWith(LINK_PREFIX)) {
      updateSpending(
        linkTransactions(spending, [transaction.id, next.slice(LINK_PREFIX.length)]),
        `Linked both sides of ${label}`,
        { announce: true },
      );
    } else if (partner && next === TRANSFER) {
      updateSpending(unlinkTransaction(spending, transaction.id), `Unlinked ${label}`, { announce: true });
    } else {
      sort(transaction, next, scope);
    }
  };

  return (
    <span ref={box} className="contents">
      <TargetSelect
        isBare
        label={`Where ${label} belongs`}
        value={value}
        onChange={choose}
        otherSides={[...(partner ? [partner] : []), ...otherSides].map(describeSide)}
        transferLabel={transaction.amount < 0 ? "Transfer from" : "Transfer to"}
        ownAccount={transaction.account}
        className="absolute -inset-y-1.5 inset-x-0 cursor-pointer text-base opacity-0"
      />
    </span>
  );
}
