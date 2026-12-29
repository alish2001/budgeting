"use client";

import { useEffect, useId, useMemo, useRef } from "react";
import { getCategoryPalette } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import { cutLens, type LensNode } from "@/lib/lens";
import { layoutBubbles, wrapLabel, type Bubble } from "@/lib/lens-layout";
import { useMorph, type Shape } from "@/lib/use-morph";
import { cn, formatWholeMoney } from "@/lib/utils";

/** Smaller than this, a bubble has no room for words. */
const LABEL_RADIUS = 24;
const RING_LABEL_RADIUS = 46;
const PINCH_STEP = 1.35;

interface LensBubblesProps {
  focus: LensNode;
  detail: number;
  size: number;
  activeId: string | null;
  onActivate: (node: LensNode | null) => void;
  onOpen: (node: LensNode) => void;
  onLeave: () => void;
  /** Pinched, on a touchscreen or trackpad: 1 for more detail, -1 for less. */
  onPinch: (step: 1 | -1) => void;
}

function drawBubble(element: Element, [x, y, r, opacity]: Shape) {
  const radius = Math.max(0, r);
  element.setAttribute("transform", `translate(${x.toFixed(2)},${y.toFixed(2)})`);
  element.setAttribute("opacity", Math.min(1, Math.max(0, opacity)).toFixed(3));
  element.querySelector("circle")?.setAttribute("r", radius.toFixed(2));
  // The ring's own label rides along its top.
  element
    .querySelector("path")
    ?.setAttribute("d", `M${-radius},0A${radius},${radius} 0 0 1 ${radius},0`);
}

/** Starts as a speck in the middle of what it's part of. */
const foldBubble = (item: Bubble, [x, y, r]: Shape): Shape => [x, y, Math.min(r * 0.35, item.r), 1];

/** Moves along with whatever is being zoomed into, like a camera would show it. */
function carryBubble([x, y, r, opacity]: Shape, from: Shape, to: Shape): Shape {
  const zoom = to[2] / Math.max(from[2], 0.01);
  return [to[0] + (x - from[0]) * zoom, to[1] + (y - from[1]) * zoom, r * zoom, opacity];
}

/** Everything as one bubble, splitting into smaller ones with more detail. */
export function LensBubbles({ focus, detail, size, activeId, onActivate, onOpen, onLeave, onPinch }: LensBubblesProps) {
  const id = useId().replace(/\W/g, "");
  const { designLanguage } = useDesignLanguage();
  const palette = getCategoryPalette(designLanguage);
  const svgRef = useRef<SVGSVGElement>(null);
  const items = useMemo(() => layoutBubbles(cutLens(focus, detail), size), [focus, detail, size]);

  // Zooming in or out, follow the inner one of the two.
  const previousFocus = useRef(focus);
  // eslint-disable-next-line react-hooks/refs -- only read to choose where the animation starts
  const inner = previousFocus.current.depth > focus.depth ? previousFocus.current : focus;
  useEffect(() => {
    previousFocus.current = focus;
  }, [focus]);

  const { shown, leaving, register } = useMorph<Bubble>(items, {
    draw: drawBubble,
    fold: foldBubble,
    carry: carryBubble,
    pivot: inner.id,
  });

  const pinchRef = useRef(onPinch);
  useEffect(() => {
    pinchRef.current = onPinch;
  }, [onPinch]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    let travel = 0;
    let startDistance = 0;

    // Trackpads report a pinch as scrolling with Ctrl held. Plain scrolling stays the page's.
    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      travel -= event.deltaY;
      if (Math.abs(travel) < 28) return;
      pinchRef.current(travel > 0 ? 1 : -1);
      travel = 0;
    };
    const distanceOf = ({ touches: [a, b] }: TouchEvent) =>
      Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) startDistance = distanceOf(event);
    };
    const handleTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 2 || startDistance === 0) return;
      event.preventDefault();
      const stretch = distanceOf(event) / startDistance;
      if (stretch < PINCH_STEP && stretch > 1 / PINCH_STEP) return;
      pinchRef.current(stretch > 1 ? 1 : -1);
      startDistance = distanceOf(event);
    };
    svg.addEventListener("wheel", handleWheel, { passive: false });
    svg.addEventListener("touchstart", handleTouchStart, { passive: true });
    svg.addEventListener("touchmove", handleTouchMove, { passive: false });
    return () => {
      svg.removeEventListener("wheel", handleWheel);
      svg.removeEventListener("touchstart", handleTouchStart);
      svg.removeEventListener("touchmove", handleTouchMove);
    };
  }, []);

  const colorOf = (node: LensNode) => palette[node.hue % palette.length];
  // Rings first, so what's inside them stays on top and can be tapped.
  const drawn = [...leaving, ...shown].sort((a, b) => a.node.depth - b.node.depth);
  const present = new Set(shown.map((item) => item.id));

  return (
    <svg
      ref={svgRef}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={`${focus.label}: ${focus.children
        .slice(0, 12)
        .map((child) => `${child.label} ${formatWholeMoney(child.total)}`)
        .join(", ")}`}
      className="block touch-pan-y select-none overflow-visible"
      onPointerLeave={() => onActivate(null)}
      onClick={(event) => {
        if (event.target === event.currentTarget) onLeave();
      }}
    >
      <defs>
        {palette.map((color, index) => (
          <radialGradient key={index} id={`${id}-${index}`} cx="0.5" cy="0.5" r="0.5" fx="0.36" fy="0.3">
            <stop offset="0%" stopColor={color} stopOpacity={0.12} />
            <stop offset="62%" stopColor={color} stopOpacity={0.26} />
            <stop offset="100%" stopColor={color} stopOpacity={0.52} />
          </radialGradient>
        ))}
      </defs>
      {drawn.map((item) => {
        const { node, isRing, level, r, isSnug } = item;
        const isWhole = level === 0;
        const color = node.depth === 0 ? "var(--muted-foreground)" : colorOf(node);
        const isActive = activeId === node.id;
        const isLeaving = !present.has(item.id);
        return (
          <g
            key={item.id}
            ref={register(item.id)}
            data-bubble={isLeaving ? undefined : node.label}
            pointerEvents={isLeaving || (isWhole && isRing) ? "none" : undefined}
            className={cn(!(isWhole && isRing) && "cursor-pointer")}
            onPointerEnter={(event) => event.pointerType === "mouse" && onActivate(node)}
            onClick={() => onOpen(node)}
          >
            <circle
              fill={isWhole && isRing ? "transparent" : isRing || node.depth === 0 ? color : `url(#${id}-${node.hue % palette.length})`}
              fillOpacity={isRing ? 0.07 : node.depth === 0 ? 0.14 : 1}
              stroke={color}
              strokeOpacity={isActive ? 1 : isWhole && isRing ? 0.18 : isRing ? 0.45 : 0.7}
              strokeWidth={isActive ? 2.5 : 1.25}
              strokeDasharray={node.isGuess && !isRing ? "3 4" : undefined}
              style={{ transition: "stroke-width 0.15s, stroke-opacity 0.15s" }}
            />
            {isRing && !isWhole && !isSnug && r > RING_LABEL_RADIUS && (
              <>
                <path id={`${id}-${item.id.replace(/\W/g, "-")}`} fill="none" />
                <RingLabel href={`#${id}-${item.id.replace(/\W/g, "-")}`} label={node.label} r={r} />
              </>
            )}
            {!isRing && r > LABEL_RADIUS && <BubbleLabel node={node} r={r} />}
          </g>
        );
      })}
    </svg>
  );
}

function RingLabel({ href, label, r }: { href: string; label: string; r: number }) {
  const fontSize = Math.min(14, Math.max(11, r / 9));
  const [text] = wrapLabel(label, Math.floor((r * 2) / (fontSize * 0.6)), 1);
  if (!text) return null;
  const line = (
    <textPath href={href} startOffset="50%">
      {text}
    </textPath>
  );
  // Along a curve each letter is drawn by itself, so the halo has to be finished
  // before any letter goes on top.
  return (
    <g fontSize={fontSize} textAnchor="middle" className="pointer-events-none font-medium">
      <text dy="0.32em" stroke="var(--background)" strokeWidth={5} strokeLinejoin="round">
        {line}
      </text>
      <text dy="0.32em" className="fill-foreground">
        {line}
      </text>
    </g>
  );
}

function BubbleLabel({ node, r }: { node: LensNode; r: number }) {
  const fontSize = Math.min(20, Math.max(10.5, r / 4.4));
  const lines = wrapLabel(node.label, Math.floor((r * 1.72) / (fontSize * 0.58)), r > 40 ? 2 : 1);
  if (lines.length === 0) return null;
  const lineHeight = fontSize * 1.14;
  const top = -(lines.length * lineHeight) / 2;
  return (
    <text textAnchor="middle" fontSize={fontSize} className="pointer-events-none fill-foreground font-medium">
      {lines.map((line, index) => (
        <tspan key={index} x={0} y={top + index * lineHeight + fontSize * 0.45}>
          {line}
        </tspan>
      ))}
      <tspan x={0} y={top + lines.length * lineHeight + fontSize * 0.55} className="tabular-nums" fillOpacity={0.72}>
        {formatWholeMoney(node.total)}
      </tspan>
    </text>
  );
}
