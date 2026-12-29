"use client";

import { useMemo } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CategoryGlyph, IconTile } from "@/components/dashboard/category-icon";
import {
  CARD_CLASS,
  COLUMNS_CLASS,
  Figures,
  GUTTER_CLASS,
  ICON_CLASS,
} from "@/components/dashboard/plan-section";
import { Reveal } from "@/components/dashboard/reveal";
import { guessCategoryIcon } from "@/lib/category-icons";
import { getCategoryPalette, getGradientEnd } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import { formatLensDate, type LensNode } from "@/lib/lens";
import { cn, formatMoney, formatPercent } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;
const SPRING = { type: "spring", stiffness: 300, damping: 34 } as const;

/** As in the plan: how far a box is set in, and the padding that keeps its figures in line. */
const NESTED = [
  { inset: 6, end: 13 },
  { inset: 5, end: 7 },
  { inset: 3, end: 3 },
];

interface SharedProps {
  /** Levels still to break into below this one. */
  detail: number;
  /** What every share and bar on the page is measured against. */
  scale: { whole: number; longest: number };
  onOpen: (node: LensNode) => void;
}

/**
 * Looks like the plan: one column of cards, largest first at every level, the
 * same columns on every line. More detail opens each category into its parts.
 */
export function LensCategories({
  focus,
  detail,
  onOpen,
}: Pick<SharedProps, "detail" | "onOpen"> & { focus: LensNode }) {
  const scale = useMemo(
    () => ({
      whole: focus.total,
      longest: Math.max(...focus.children.map((node) => node.total), 1),
    }),
    [focus],
  );
  // Inside a single shop there's nothing left to give a card of its own.
  const isList = !focus.children.some(isGroup);
  return (
    <ul
      className={cn(
        "flex flex-col",
        isList ? cn(CARD_CLASS, "divide-y divide-border/60") : "gap-3",
      )}
    >
      <AnimatePresence initial={false}>
        {focus.children.map((node) => (
          <Fold key={node.id} className={isList ? undefined : CARD_CLASS}>
            <Branch node={node} scale={scale} detail={detail - 1} depth={0} onOpen={onOpen} />
          </Fold>
        ))}
      </AnimatePresence>
    </ul>
  );
}

/** A kind of spending, rather than a shop or a single visit. */
function isGroup({ id, children }: LensNode): boolean {
  return children.length > 0 && !id.startsWith("m:");
}

function useColor(node: LensNode): string {
  const { designLanguage } = useDesignLanguage();
  const palette = getCategoryPalette(designLanguage);
  return palette[node.hue % palette.length];
}

/** Eases its height, so what's below is pushed along instead of jumping. */
function Fold({ children, className }: { children: React.ReactNode; className?: string }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.li
      initial={{ height: 0, opacity: 0, overflow: "hidden" }}
      animate={{ height: "auto", opacity: 1, transitionEnd: { overflow: "clip" } }}
      exit={{ height: 0, opacity: 0, overflow: "hidden" }}
      transition={{ duration: reduceMotion ? 0 : 0.22, ease: EASE }}
      className={className}
    >
      {children}
    </motion.li>
  );
}

function Branch({ node, scale, detail, depth, onOpen }: SharedProps & { node: LensNode; depth: number }) {
  const color = useColor(node);
  const isHeading = isGroup(node);
  const isOpen = detail > 0 && node.children.length > 0;
  const nested = isHeading && depth > 0 ? NESTED[Math.min(depth, NESTED.length) - 1] : null;

  const content = (
    <>
      <button
        type="button"
        onClick={() => onOpen(node)}
        className={cn(
          "relative w-full text-left outline-none transition-[background-color] duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          GUTTER_CLASS,
          COLUMNS_CLASS,
          isHeading
            ? "bg-[color-mix(in_oklab,var(--tint)_var(--band),transparent)] hover:bg-[color-mix(in_oklab,var(--tint)_22%,transparent)]"
            : "min-h-10 text-sm hover:bg-muted/60 pointer-coarse:min-h-11",
          isHeading && (depth === 0 ? "min-h-13" : "min-h-11"),
        )}
        style={{ "--tint": color, "--band": depth === 0 ? "10%" : "7%" } as React.CSSProperties}
      >
        {isHeading && (
          <IconTile color={color} className={ICON_CLASS}>
            <CategoryGlyph id={guessCategoryIcon(node.label)} />
          </IconTile>
        )}
        <span className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "truncate",
              isHeading && "font-semibold",
              isHeading && (depth === 0 ? "text-base tracking-tight" : "text-sm"),
            )}
          >
            {node.label}
          </span>
          {!isHeading && node.isGuess && <GuessMark />}
          {!isHeading && (
            <span
              className={cn(
                "shrink-0 text-xs tabular-nums text-muted-foreground",
                // On a phone the name needs the room more.
                node.isGuess && "max-sm:hidden",
              )}
            >
              {describeVisits(node)}
            </span>
          )}
        </span>
        <Figures
          isHeading={isHeading}
          bar={node.total / scale.longest}
          color={isHeading ? `linear-gradient(90deg, ${color}, ${getGradientEnd(color)})` : color}
          percent={formatPercent((Math.max(node.total, 0) / (scale.whole || 1)) * 100)}
        >
          <span className={cn(isHeading && "font-semibold", isHeading && (depth === 0 ? "text-base tracking-tight" : "text-sm"))}>
            {formatMoney(node.total)}
          </span>
        </Figures>
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <Reveal key="parts">
            <ul
              className={cn(
                "divide-y divide-border/60",
                // A shop's visits, set in from its name.
                !isHeading && "border-t border-border/60 text-muted-foreground [--gutter:4.25rem] pointer-fine:[--gutter:5rem]",
              )}
            >
              {node.children.map((child) => (
                <li key={child.id}>
                  <Branch node={child} scale={scale} detail={detail - 1} depth={depth + 1} onOpen={onOpen} />
                </li>
              ))}
            </ul>
          </Reveal>
        )}
      </AnimatePresence>
    </>
  );

  if (!nested) return content;
  return (
    <div className="py-2">
      <div
        className="ml-3 overflow-clip rounded-xl border border-border bg-card sm:ml-(--gutter)"
        style={{ marginRight: nested.inset, "--end": `${nested.end}px` } as React.CSSProperties}
      >
        {content}
      </div>
    </div>
  );
}

function ShareRule({ share, color }: { share: number; color: string }) {
  return (
    <span aria-hidden="true" className="block h-px bg-border">
      <motion.span
        className="-mt-px block h-0.5 w-full opacity-55"
        style={{ background: color, originX: 0 }}
        initial={{ scaleX: 0 }}
        animate={{ scaleX: Math.min(Math.max(share, 0), 1) }}
        transition={SPRING}
      />
    </span>
  );
}

/** A part and what it came to. Purchases show their day, groups how many they hold. */
export function LensRow({
  node,
  whole,
  isActive,
  onOpen,
  onActivate,
}: {
  node: LensNode;
  whole: number;
  isActive?: boolean;
  onOpen: (node: LensNode) => void;
  onActivate?: (node: LensNode | null) => void;
}) {
  const color = useColor(node);
  return (
    <button
      type="button"
      onClick={() => onOpen(node)}
      onPointerEnter={(event) => event.pointerType === "mouse" && onActivate?.(node)}
      onPointerLeave={() => onActivate?.(null)}
      className={cn(
        "block w-full text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring",
        isActive && "bg-muted/60",
      )}
    >
      <span className="flex min-h-11 items-center gap-3">
        <span className="min-w-0 truncate">{node.label}</span>
        {node.isGuess && <GuessMark />}
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {describeVisits(node)}
        </span>
        <span className="ml-auto shrink-0 font-medium tabular-nums">{formatMoney(node.total)}</span>
      </span>
      <ShareRule share={node.total / (whole || 1)} color={color} />
    </button>
  );
}

export function GuessMark() {
  return (
    <span className="shrink-0 rounded-full border border-dashed border-muted-foreground/60 px-1.5 text-[11px] leading-4 text-muted-foreground">
      guess
    </span>
  );
}

/** How often, or the day if it was once. */
function describeVisits({ label, purchases }: LensNode): string {
  if (purchases.length > 1) return `×${purchases.length}`;
  const date = formatLensDate(purchases[0].date);
  return date === label ? "" : date;
}
