"use client";

import { useId, useMemo, useState } from "react";
import { getCategoryPalette, getGradientEnd } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import { cutLens, type LensNode } from "@/lib/lens";
import { FLOW_NODE_WIDTH, layoutLensFlow, lensRibbon, wrapLabel, type FlowPart } from "@/lib/lens-layout";
import { useElementWidth } from "@/lib/use-element-width";
import { useMorph, type Shape } from "@/lib/use-morph";
import { cn, formatMoney, formatWholeMoney } from "@/lib/utils";

function drawPart(element: Element, shape: Shape) {
  const [x, y, height] = shape;
  element.setAttribute("opacity", Math.min(1, Math.max(0, shape[5])).toFixed(3));
  element.querySelector("[data-ribbon]")?.setAttribute("d", lensRibbon(shape));
  const bar = element.querySelector("[data-bar]");
  bar?.setAttribute("x", x.toFixed(2));
  bar?.setAttribute("y", y.toFixed(2));
  bar?.setAttribute("height", Math.max(0, height).toFixed(2));
  element
    .querySelector("[data-label]")
    ?.setAttribute("transform", `translate(${(x + FLOW_NODE_WIDTH + 7).toFixed(2)},${(y + height / 2).toFixed(2)})`);
}

/** Slides out from behind the bar it's part of. */
const foldPart = ({ shape }: FlowPart, [x, y, height]: Shape): Shape => [
  x,
  y + height / 2 - shape[2] / 2,
  shape[2],
  x,
  y + height / 2 - shape[2] / 2,
  1,
];

interface LensFlowProps {
  focus: LensNode;
  detail: number;
  activeId: string | null;
  onActivate: (node: LensNode | null) => void;
  onOpen: (node: LensNode) => void;
  onLeave: () => void;
  /** What came in and wasn't spent, when all of it is in view. */
  unspent?: { id: string; label: string; total: number; tint: string }[];
}

/** The same money, splitting from left to right with a column per level of detail. */
export function LensFlow({ focus, detail, activeId, onActivate, onOpen, onLeave, unspent }: LensFlowProps) {
  const id = useId().replace(/\W/g, "");
  const { designLanguage } = useDesignLanguage();
  const palette = getCategoryPalette(designLanguage);
  const [containerRef, width] = useElementWidth<HTMLDivElement>();
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const isCompact = width < 640;

  const { parts, height } = useMemo(
    () =>
      layoutLensFlow(cutLens(focus, detail), {
        width: Math.max(width, 280),
        moneyHeight: isCompact ? 380 : 460,
        labelColumn: isCompact ? 132 : 210,
        slot: 23,
        maxParts: isCompact ? 5 : 7,
        unfolded,
        unspent,
      }),
    [focus, detail, width, isCompact, unfolded, unspent],
  );
  const { shown, leaving, register } = useMorph<FlowPart>(parts, { draw: drawPart, fold: foldPart });

  const open = (part: FlowPart) => {
    if (part.folded) setUnfolded(new Set([...unfolded, part.node.id]));
    else if (part.level === 0) onLeave();
    else onOpen(part.node);
  };

  const present = new Set(shown.map((part) => part.id));
  const drawn = [...leaving, ...shown].sort((a, b) => a.level - b.level);

  return (
    <div ref={containerRef} className="w-full">
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="group"
          aria-label={`Where ${formatWholeMoney(focus.total)} went`}
          onPointerLeave={() => onActivate(null)}
          className="block overflow-visible"
        >
          <defs>
            {palette.map((color, index) => (
              <linearGradient key={index} id={`${id}-${index}`}>
                <stop offset="0%" stopColor={color} stopOpacity={0.34} />
                <stop offset="100%" stopColor={getGradientEnd(color)} stopOpacity={0.16} />
              </linearGradient>
            ))}
          </defs>
          {drawn.map((part) => {
            const { node, level, isLeaf, folded, tint } = part;
            const isWhole = node.depth === 0 && !folded;
            const hue = node.hue % palette.length;
            const color = tint ?? (isWhole || (folded && node.depth === 0) ? "var(--muted-foreground)" : palette[hue]);
            const isActive = activeId !== null && activeId === (folded ? part.id : node.id);
            const isLeaving = !present.has(part.id);
            const amount = isLeaf ? formatWholeMoney(part.total) : "";
            const limit = Math.floor((part.labelWidth - (isLeaf ? amount.length * 7.5 + 8 : 0)) / 7);
            const [label] = level === 0 ? [] : wrapLabel(part.label, limit, 1);
            const canGoOut = !tint && (level > 0 || focus.depth > 0);
            return (
              <g
                key={part.id}
                ref={register(part.id)}
                role={canGoOut && !isLeaving ? "button" : undefined}
                tabIndex={canGoOut && !isLeaving ? 0 : undefined}
                aria-label={
                  level === 0
                    ? `Back out of ${node.label}`
                    : `${part.label}, ${formatMoney(part.total)}${folded ? `, smaller parts of ${node.label}` : ""}`
                }
                pointerEvents={isLeaving ? "none" : undefined}
                className={cn("group/part outline-none", canGoOut && "cursor-pointer")}
                onPointerEnter={(event) => event.pointerType === "mouse" && onActivate(folded || tint ? null : node)}
                onClick={() => canGoOut && open(part)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  if (canGoOut) open(part);
                }}
              >
                {level > 0 && (
                  <path
                    data-ribbon=""
                    fill={tint ?? (folded && node.depth === 0 ? "var(--track)" : `url(#${id}-${hue})`)}
                    fillOpacity={tint ? 0.16 : folded && node.depth === 0 ? 0.4 : 1}
                    className={cn("transition-[filter] duration-150 group-hover/part:brightness-125", isActive && "brightness-125")}
                  />
                )}
                <rect
                  data-bar=""
                  width={FLOW_NODE_WIDTH}
                  rx={Math.min(FLOW_NODE_WIDTH / 2, part.height / 2)}
                  fill={color}
                  fillOpacity={folded ? 0.55 : 1}
                  className="group-focus-visible/part:stroke-ring group-focus-visible/part:stroke-[3]"
                />
                {label && (
                  <g data-label="" className="pointer-events-none text-[13px]">
                    {/* A wide halo, so names stay readable where ribbons run behind them. */}
                    <text
                      dy="0.34em"
                      stroke="var(--background)"
                      strokeOpacity={isLeaf ? 0 : 0.75}
                      strokeWidth={4}
                      strokeLinejoin="round"
                      paintOrder="stroke"
                      className={cn("fill-foreground", !isLeaf && "font-medium", folded > 0 && "fill-muted-foreground")}
                    >
                      {label}
                    </text>
                    {isLeaf && (
                      <text
                        dy="0.34em"
                        x={part.labelWidth}
                        textAnchor="end"
                        className="fill-muted-foreground tabular-nums"
                      >
                        {amount}
                      </text>
                    )}
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
