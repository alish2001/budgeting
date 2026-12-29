"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { getCategoryPalette, getGradientEnd } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import { formatLensDate, type LensNode } from "@/lib/lens";
import { cn, formatMoney } from "@/lib/utils";

const EASE = [0.22, 1, 0.36, 1] as const;
const SPRING = { type: "spring", stiffness: 300, damping: 34 } as const;

interface SharedProps {
  /** Levels still to break into below this one. */
  detail: number;
  onOpen: (node: LensNode) => void;
}

/**
 * Like the plan's sections: one column, largest first at every level. More
 * detail opens each category into the ones inside it.
 */
export function LensCategories({ focus, detail, onOpen }: SharedProps & { focus: LensNode }) {
  return (
    <ul className="flex max-w-3xl flex-col gap-3">
      <AnimatePresence initial={false}>
        {focus.children.map((node) => (
          <Fold key={node.id} className="overflow-hidden rounded-xl border border-border bg-card">
            <Branch node={node} whole={focus.total} detail={detail - 1} level={0} onOpen={onOpen} />
          </Fold>
        ))}
      </AnimatePresence>
    </ul>
  );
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
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0, overflow: "hidden" }}
      transition={{ duration: reduceMotion ? 0 : 0.28, ease: EASE }}
      className={className}
    >
      {children}
    </motion.li>
  );
}

function Branch({ node, whole, detail, level, onOpen }: SharedProps & { node: LensNode; whole: number; level: number }) {
  const color = useColor(node);
  const isOpen = detail > 0 && node.children.length > 0;
  const isGroup = node.children.length > 0 && !node.id.startsWith("m:");
  const share = Math.min(1, Math.max(0, node.total / (whole || 1)));

  return (
    <>
      <button
        type="button"
        onClick={() => onOpen(node)}
        className={cn(
          "flex w-full items-center gap-3 px-4 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          level === 0 ? "min-h-14" : "min-h-10 text-sm pointer-coarse:min-h-11",
        )}
      >
        {level === 0 && (
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
        )}
        <span
          className={cn(
            "min-w-0 truncate",
            level === 0 ? "text-lg font-semibold tracking-tight" : isGroup ? "font-semibold" : "text-muted-foreground",
          )}
        >
          {node.label}
        </span>
        {node.isGuess && !isGroup && <GuessMark />}
        {!isGroup && (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {describeVisits(node)}
          </span>
        )}
        <span aria-hidden="true" className="ml-auto h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-[var(--track)]/50 max-sm:hidden">
          <motion.span
            className="block h-full w-full rounded-full"
            style={{
              background: `linear-gradient(90deg, ${color}, ${getGradientEnd(color)})`,
              originX: 0,
              opacity: isGroup ? 1 : 0.55,
            }}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: share }}
            transition={SPRING}
          />
        </span>
        <span
          className={cn(
            "shrink-0 text-right tabular-nums sm:w-24",
            "max-sm:ml-auto",
            level === 0 ? "text-lg font-semibold tracking-tight" : isGroup && "font-semibold",
          )}
        >
          {formatMoney(node.total)}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="parts"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.28, ease: EASE }}
            className="overflow-hidden"
          >
            {/* The line runs from a category down past everything in it. */}
            <ul
              className={cn("border-l", level === 0 ? "mb-3 ml-[1.28rem]" : "mb-1.5 ml-4")}
              style={{ borderColor: `color-mix(in oklab, ${color} 55%, transparent)` }}
            >
              {node.children.map((child) => (
                <li key={child.id}>
                  <Branch node={child} whole={node.total} detail={detail - 1} level={level + 1} onOpen={onOpen} />
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </>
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
