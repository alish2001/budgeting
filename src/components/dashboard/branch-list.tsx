"use client";

import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { CategoryGlyph, IconTile } from "@/components/dashboard/category-icon";
import { EntryList } from "@/components/dashboard/entry-list";
import { CARD_CLASS } from "@/components/dashboard/plan-section";
import { Reveal } from "@/components/dashboard/reveal";
import { useColorOf } from "@/components/dashboard/transaction-row";
import { getGradientEnd } from "@/lib/design-language";
import type { Branch } from "@/lib/overview";
import { cn, formatWholeMoney } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;

/** The plan's categories with what really went to them. Every level opens the same way, down to the purchases. */
export function BranchList({ branches }: { branches: Branch[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {branches.map((branch) => (
        <li key={branch.id} className={CARD_CLASS}>
          <BranchRow branch={branch} depth={0} />
        </li>
      ))}
    </ul>
  );
}

function BranchRow({ branch, depth }: { branch: Branch; depth: number }) {
  const [isOpen, setIsOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  const color = useColorOf()(branch.colorOf);
  const { label, icon, isCategory, planned, actual, branches, entries } = branch;
  const share = planned > 0 ? Math.min(1, Math.max(0, actual / planned)) : actual > 0 ? 1 : 0;
  const isTop = depth === 0;

  return (
    <>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          "relative block w-full px-4 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          isTop ? "py-3.5" : "py-2.5",
          isCategory
            ? "bg-[color-mix(in_oklab,var(--tint)_var(--band),transparent)] hover:bg-[color-mix(in_oklab,var(--tint)_20%,transparent)]"
            : "hover:bg-muted/60",
        )}
        style={{ "--tint": color, "--band": isTop ? "10%" : "7%" } as React.CSSProperties}
      >
        <span className="flex min-h-6 items-center gap-3 text-sm">
          <IconTile color={color} className={isTop ? "size-7 [&_svg]:size-4" : undefined}>
            <CategoryGlyph id={icon} />
          </IconTile>
          <span className={cn("min-w-0 flex-1 truncate", isCategory && "font-semibold", isTop && "text-base tracking-tight")}>
            {label}
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            <span className={cn("text-foreground", isCategory ? "font-semibold" : "font-medium")}>{formatWholeMoney(actual)}</span>
            {planned > 0 && ` of ${formatWholeMoney(planned)}`}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200", isOpen && "rotate-180")}
          />
        </span>
        <span
          aria-hidden="true"
          className={cn("block overflow-hidden rounded-full bg-[var(--track)]", isTop ? "mt-3 h-1.5" : "mt-2 h-1")}
        >
          <motion.span
            className="block h-full origin-left rounded-full"
            style={{ background: `linear-gradient(90deg, ${color}, ${getGradientEnd(color)})` }}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: share }}
            transition={{ type: "spring", stiffness: 200, damping: 32 }}
          />
        </span>
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <Reveal key="inside">
            {branches.length > 0 && (
              <ul className="space-y-2 p-2 sm:p-3">
                {branches.map((inner, index) => (
                  <motion.li
                    key={inner.id}
                    initial={reduceMotion ? false : { opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.28, delay: Math.min(index, 8) * 0.025, ease: EASE }}
                    className={cn("overflow-clip rounded-xl", inner.isCategory && "border border-border")}
                  >
                    <BranchRow branch={inner} depth={depth + 1} />
                  </motion.li>
                ))}
              </ul>
            )}
            {entries.length > 0 && (
              <EntryList entries={entries} className="px-4 py-1.5" />
            )}
            {branches.length + entries.length === 0 && (
              <p className="px-4 py-3 text-xs text-muted-foreground">No purchases here.</p>
            )}
          </Reveal>
        )}
      </AnimatePresence>
    </>
  );
}
