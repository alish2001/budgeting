"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import type { AccountFacts, HoldingRow } from "@/backend/queries";
import { colorOf } from "@/components/rewind/worth-chart";
import { cn, formatWholeMoney } from "@/lib/utils";

export type Angle = "asset" | "account";

const SPRING = { type: "spring", stiffness: 420, damping: 40 } as const;
const units = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const price = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6 });

/** "545.12 units at $47.01", for things that come in units. */
function describe(row: HoldingRow, count = row.units): string | null {
  if (row.assetKind === "currency" || row.assetKind === "property" || row.assetKind === "vehicle") return null;
  const word = row.assetKind === "stock" ? "shares" : row.assetKind === "crypto" ? "coins" : "units";
  return `${units.format(count)} ${word}${row.price ? ` at ${price.format(row.price)} ${row.quote}` : ""}`;
}

/** Without a price it isn't worth nothing; nobody knows. */
const isUnpriced = (row: HoldingRow) => row.assetKind !== "currency" && row.price === null;

function describeFacts(facts: AccountFacts | undefined): string[] {
  if (!facts) return [];
  const { rate, payment, paymentsPerYear, product } = facts;
  const often = { 12: "a month", 24: "twice a month", 26: "every two weeks", 52: "a week" }[paymentsPerYear ?? 0];
  const rewards = product?.facts.rewards as Record<string, number> | undefined;
  return [
    rate !== null ? `${rate}% interest now` : "",
    payment !== null && often ? `${formatWholeMoney(payment)} ${often}` : "",
    rewards ? `${rewards.groceries}x points on groceries, ${rewards.travel}x on travel` : "",
  ].filter(Boolean);
}

interface HoldingsListProps {
  rows: HoldingRow[];
  facts: AccountFacts[];
  angle: Angle;
  /** Opens what a person said about something, to change it or to add what came before. */
  onOpenPast: (row: HoldingRow) => void;
}

const THINGS = ["property", "vehicle", "other"];
const LOANS = ["loan", "mortgage", "line_of_credit"];

/** What there is to do about something's past, if anything. */
function nameChange(row: HoldingRow, facts: AccountFacts | undefined): string | null {
  if (LOANS.includes(row.accountKind)) return facts?.principal ? "Change" : "Add its past";
  // A source that only knows what it's worth
  if (row.assetKind === "currency") return THINGS.includes(row.accountKind) ? "Add its past" : null;
  return THINGS.includes(row.assetKind) ? "Change" : "Buys and sells";
}

/** One set of holdings, turned either way: each thing and where it is, or each account and what's in it. */
export function HoldingsList({ rows, facts, angle, onOpenPast }: HoldingsListProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const lines = useMemo(() => {
    const byId = new Map<string, HoldingRow[]>();
    for (const row of rows) {
      // Money is money, but what's owed on a card isn't the same thing as cash in the bank.
      const id = angle === "account" ? row.accountId
        : row.assetKind === "currency" ? (row.value < 0 ? `owed-${row.accountId}` : `${row.assetId}-${row.group}`) : row.assetId;
      byId.set(id, [...(byId.get(id) ?? []), row]);
    }
    return [...byId].map(([id, parts]) => {
      const [first] = parts;
      const isMoney = first.assetKind === "currency";
      return {
        id, parts, first,
        name: angle === "account" || first.value < 0 ? first.account : isMoney ? (first.group === "cash" ? "Cash" : `Cash in ${first.group}`) : first.asset,
        value: parts.reduce((sum, { value }) => sum + value, 0),
        isEstimate: parts.some(({ isEstimate }) => isEstimate),
      };
    }).sort((a, b) => b.value - a.value);
  }, [rows, angle]);
  const most = Math.max(1, ...lines.map(({ value }) => Math.abs(value)));

  return (
    <ul>
      <AnimatePresence initial={false} mode="popLayout">
        {lines.map(({ id, parts, first, name, value, isEstimate }) => {
          const isOpen = openId === id;
          const note = angle === "account"
            ? [first.institution, parts.length > 1 ? `${parts.length} things in it` : describe(first)].filter(Boolean).join(" · ")
            : [describe(first, parts.reduce((sum, part) => sum + part.units, 0)), parts.length > 1 ? `in ${parts.length} accounts` : first.value < 0 ? first.institution : first.assetKind !== "property" && first.assetKind !== "vehicle" ? first.account : null].filter(Boolean).join(" · ");
          return (
            <motion.li
              key={id} layout="position" transition={SPRING}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="border-b border-border/70"
            >
              <button
                type="button" aria-expanded={isOpen} onClick={() => setOpenId(isOpen ? null : id)}
                className="group grid w-full grid-cols-[1fr_auto_1rem] items-center gap-x-3 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{name}</span>
                  <span className="block min-h-4 truncate text-xs text-muted-foreground tabular-nums">{note}</span>
                </span>
                <span className="text-right tabular-nums">
                  <span className="block font-medium">{parts.every(isUnpriced) ? "No price" : formatWholeMoney(value)}</span>
                  <span className="block min-h-4 text-xs text-muted-foreground">{isEstimate ? "worked out" : ""}</span>
                </span>
                <ChevronDown aria-hidden className={cn("size-4 text-muted-foreground transition-transform", isOpen && "rotate-180")} />
                <span aria-hidden className="col-span-3 mt-2 h-1 overflow-hidden rounded-full bg-muted">
                  <span className="block h-full origin-left rounded-full transition-transform duration-200 ease-out"
                    style={{ background: colorOf(first.group), transform: `scaleX(${Math.abs(value) / most})` }} />
                </span>
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.22, ease: "easeOut" }} className="overflow-hidden">
                    <ul className="space-y-2 pb-4 pl-4 text-sm">
                      {parts.map((part) => {
                        const about = facts.find(({ accountId }) => accountId === part.accountId);
                        const change = nameChange(part, about);
                        return (
                        <li key={part.accountId + part.assetId} className="flex items-baseline justify-between gap-4">
                          <span className="min-w-0">
                            <span className="block truncate">{angle === "asset" ? part.account : part.assetKind === "currency" ? (part.value < 0 ? "Owed" : "Cash") : part.asset}</span>
                            <span className="block text-xs text-muted-foreground tabular-nums">
                              {[describe(part), ...describeFacts(about)].filter(Boolean).join(" · ")}
                            </span>
                            {change && (
                              <button type="button" onClick={() => onOpenPast(part)} aria-label={`${change}: ${part.account}`}
                                className="-ml-1 mt-1 min-h-8 rounded-md px-1 text-sm underline underline-offset-4 outline-none hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
                                {change}
                              </button>
                            )}
                          </span>
                          <span className="tabular-nums">{isUnpriced(part) ? "No price" : formatWholeMoney(part.value)}</span>
                        </li>
                        );
                      })}
                    </ul>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}
