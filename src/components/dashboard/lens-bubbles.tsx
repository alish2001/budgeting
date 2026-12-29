"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getCategoryPalette } from "@/lib/design-language";
import { useDesignLanguage } from "@/lib/design-language-context";
import type { LensNode } from "@/lib/lens";
import {
  findBubble,
  fitBubble,
  fitLabel,
  getBubbleInView,
  HOME,
  keepInside,
  layoutBubbles,
  moveView,
  wrapLabel,
  zoomView,
  type Bubble,
  type View,
} from "@/lib/lens-layout";
import { formatWholeMoney } from "@/lib/utils";

/** A bubble starts opening at this share of the stage, and is open at the second. */
const OPENS_AT = 0.29;
const OPEN_AT = 0.41;
/** Speeds at which the camera catches up: following a hand, or travelling by itself. */
const FOLLOW = 18;
const TRAVEL = 7;
const BUTTON_ZOOM = 1.8;
/** Below this many pixels, letters are only noise. */
const SMALLEST_TEXT = 8.5;
const LARGEST_TEXT = 26;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

interface LensBubblesProps {
  tree: LensNode;
  focus: LensNode;
  width: number;
  height: number;
  activeId: string | null;
  onActivate: (node: LensNode | null) => void;
  /** Clicked: go there. */
  onOpen: (node: LensNode) => void;
  onLeave: () => void;
  /** The camera got somewhere by zooming or dragging. */
  onArrive: (node: LensNode) => void;
}

interface Parts {
  group: SVGGElement;
  circle: SVGCircleElement;
  label: SVGGElement | null;
  fontSize: number;
  arc: SVGPathElement | null;
  arcLabel: SVGGElement | null;
}

/**
 * Bubbles inside bubbles, moved through like a map: scroll, pinch or click to
 * get closer, and each one opens into its parts as it fills the view.
 */
export function LensBubbles({
  tree,
  focus,
  width,
  height,
  activeId,
  onActivate,
  onOpen,
  onLeave,
  onArrive,
}: LensBubblesProps) {
  const id = useId().replace(/\W/g, "");
  const reduceMotion = useReducedMotion();
  const { designLanguage } = useDesignLanguage();
  const palette = getCategoryPalette(designLanguage);
  const svgRef = useRef<SVGSVGElement>(null);
  const size = Math.min(width, height);

  const root = useMemo(() => layoutBubbles(tree), [tree]);
  const all = useMemo(() => {
    const list: Bubble[] = [];
    // Parents first, so parts are drawn over them.
    const add = (bubble: Bubble) => {
      list.push(bubble);
      bubble.parts.forEach(add);
    };
    add(root);
    return list;
  }, [root]);
  const narrowest = useMemo(
    () => Math.min(...all.map(({ r, parts }) => (parts.length > 0 ? fitBubble({ r } as Bubble).width : r * 3))),
    [all],
  );

  const parts = useRef(new Map<string, Parts>());
  const view = useRef<View>(HOME);
  const target = useRef<View>(HOME);
  const speed = useRef(TRAVEL);
  const frame = useRef(0);
  /** Where bubbles were before regrouping, and how far they've come since. */
  const moving = useRef<{ from: Map<string, Bubble>; share: number } | null>(null);
  const placeNow = useRef(new Map<string, Bubble>());
  const lastRoot = useRef<Bubble | null>(null);
  const arrivedAt = useRef(focus.id);
  const [isHome, setIsHome] = useState(true);

  const draw = useCallback(() => {
    const { x, y, width: across } = view.current;
    const scale = size / across;
    const shift = moving.current;
    const ease = shift ? 1 - (1 - shift.share) ** 3 : 1;
    const hide = (bubble: Bubble) => {
      const part = parts.current.get(bubble.node.id);
      if (!part || part.group.style.display === "none") return;
      part.group.style.display = "none";
      bubble.parts.forEach(hide);
    };
    const show = (bubble: Bubble, visible: number, level: number) => {
      const part = parts.current.get(bubble.node.id);
      if (!part) return;
      let place = bubble;
      if (shift) {
        const from = shift.from.get(bubble.node.id) ?? { ...bubble, r: 0 };
        place = {
          ...bubble,
          x: from.x + (bubble.x - from.x) * ease,
          y: from.y + (bubble.y - from.y) * ease,
          r: from.r + (bubble.r - from.r) * ease,
        };
      }
      placeNow.current.set(bubble.node.id, place);
      const r = place.r * scale;
      const left = width / 2 + (place.x - x) * scale;
      const top = height / 2 + (place.y - y) * scale;
      const isOutside = left + r < 0 || left - r > width || top + r < 0 || top - r > height;
      if (visible < 0.01 || r < 0.8 || (isOutside && level > 0)) return hide(bubble);

      const open =
        bubble.parts.length === 0 ? 0 : level === 0 ? 1 : clamp((r / size - OPENS_AT) / (OPEN_AT - OPENS_AT));
      const { group, circle, label, fontSize, arc, arcLabel } = part;
      group.style.display = "";
      group.setAttribute("transform", `translate(${left.toFixed(2)},${top.toFixed(2)})`);
      group.setAttribute("opacity", visible.toFixed(3));
      circle.setAttribute("r", r.toFixed(2));
      // An open bubble is a ring, so its parts carry the colour.
      circle.setAttribute("fill-opacity", (level === 0 ? 0 : 1 - open * 0.78).toFixed(3));
      circle.setAttribute("stroke-opacity", (level === 0 ? 0.2 : 0.75 - open * 0.35).toFixed(3));

      if (label) {
        const zoom = Math.min(r / 100, LARGEST_TEXT / fontSize);
        const letters = zoom * fontSize;
        // Its own name is gone before the ones inside come up, so they never overlap.
        const shown = clamp(2.4 - open * 6) * clamp((letters - SMALLEST_TEXT) / 1.5);
        label.style.display = shown > 0 ? "" : "none";
        label.setAttribute("opacity", shown.toFixed(3));
        label.setAttribute("transform", `scale(${zoom.toFixed(4)})`);
      }
      if (arc && arcLabel) {
        const shown = level === 0 ? 0 : clamp(open * 2 - 1);
        arcLabel.style.display = shown > 0 ? "" : "none";
        arcLabel.setAttribute("opacity", shown.toFixed(3));
        if (shown > 0) arc.setAttribute("d", `M${-r},0A${r},${r} 0 0 1 ${r},0`);
      }
      if (open === 0) bubble.parts.forEach(hide);
      else bubble.parts.forEach((child) => show(child, visible * clamp((open - 0.35) * 2.5), level + 1));
    };
    show(root, 1, 0);
  }, [root, size, width, height]);

  const drawRef = useRef(draw);
  const start = useCallback(() => {
    cancelAnimationFrame(frame.current);
    let last = performance.now();
    const tick = (now: number) => {
      const elapsed = Math.min(now - last, 50) / 1000;
      last = now;
      const share = reduceMotion ? 1 : 1 - Math.exp(-speed.current * elapsed);
      view.current = moveView(view.current, target.current, share);
      const goal = target.current;
      const isThere =
        Math.abs(Math.log(view.current.width / goal.width)) < 0.001 &&
        Math.hypot(view.current.x - goal.x, view.current.y - goal.y) < goal.width * 0.0008;
      if (isThere) view.current = goal;
      if (moving.current) {
        moving.current.share = reduceMotion ? 1 : moving.current.share + elapsed / 0.6;
        if (moving.current.share >= 1) moving.current = null;
      }
      drawRef.current();
      if (!isThere || moving.current) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, [reduceMotion]);
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      arrivedAt.current = "";
    },
    [],
  );

  const setTarget = useCallback(
    (next: View, pace: number) => {
      target.current = next;
      speed.current = pace;
      setIsHome(next.width >= HOME.width * 0.999);
      start();
    },
    [start],
  );

  useLayoutEffect(() => {
    parts.current = new Map(
      [...(svgRef.current?.querySelectorAll<SVGGElement>("[data-index]") ?? [])].map((group) => {
        const label = group.querySelector<SVGGElement>("[data-label]");
        return [
          all[Number(group.dataset.index)].node.id,
          {
            group,
            circle: group.querySelector("circle")!,
            label,
            fontSize: Number(label?.dataset.label ?? 0),
            arc: group.querySelector("path"),
            arcLabel: group.querySelector<SVGGElement>("[data-arc]"),
          },
        ];
      }),
    );
  }, [all]);

  // Before paint, so bubbles never show up without a place.
  useLayoutEffect(() => {
    drawRef.current = draw;
    if (lastRoot.current !== root) {
      if (lastRoot.current) moving.current = { from: new Map(placeNow.current), share: 0 };
      // The first time, everything grows out of the middle.
      else moving.current = { from: new Map(all.slice(1).map((bubble) => [bubble.node.id, { ...bubble, x: 0, y: 0, r: 0 }])), share: 0 };
      placeNow.current.clear();
      lastRoot.current = root;
      arrivedAt.current = "";
    }
    draw();
  }, [draw, root, all]);

  // Travel to wherever the page went, unless the camera is what took it there.
  useEffect(() => {
    if (arrivedAt.current === focus.id) return;
    arrivedAt.current = focus.id;
    setTarget(fitBubble(findBubble(root, focus.id) ?? root), TRAVEL);
  }, [focus, root, setTarget]);

  const steer = useCallback(
    (next: View, pace = FOLLOW) => {
      setTarget(next, pace);
      const here = getBubbleInView(root, next).node;
      if (here.id === arrivedAt.current) return;
      arrivedAt.current = here.id;
      onArrive(here);
    },
    [root, setTarget, onArrive],
  );

  const zoomAt = useCallback(
    (factor: number, clientX?: number, clientY?: number, pace?: number) => {
      const box = svgRef.current?.getBoundingClientRect();
      if (!box) return;
      const from = target.current;
      const scale = size / from.width;
      const at = {
        x: from.x + ((clientX ?? box.left + width / 2) - box.left - width / 2) / scale,
        y: from.y + ((clientY ?? box.top + height / 2) - box.top - height / 2) / scale,
      };
      let next = zoomView(from, factor, at, narrowest);
      if (factor > 1) {
        // Drift towards the middle of the bubble being approached, so it ends up filling the view.
        const inView = getBubbleInView(root, from);
        const aim = inView.parts.find((part) => Math.hypot(part.x - at.x, part.y - at.y) < part.r) ?? inView;
        const pull = 1 - factor ** -0.9;
        next = keepInside({ ...next, x: next.x + (aim.x - next.x) * pull, y: next.y + (aim.y - next.y) * pull });
      }
      steer(next, pace);
    },
    [root, narrowest, size, width, height, steer],
  );

  const zoomRef = useRef(zoomAt);
  const steerRef = useRef(steer);
  useEffect(() => {
    zoomRef.current = zoomAt;
    steerRef.current = steer;
  }, [zoomAt, steer]);
  const sizeRef = useRef(size);
  useEffect(() => {
    sizeRef.current = size;
  }, [size]);

  const wasDragged = useRef(false);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    let lastZoom = 0;
    const isOut = () => target.current.width >= HOME.width * 0.999;

    const handleWheel = (event: WheelEvent) => {
      // All the way out, scrolling on moves the page, but not in the same swipe.
      if (event.deltaY > 0 && isOut() && !event.ctrlKey && event.timeStamp - lastZoom > 250) return;
      event.preventDefault();
      lastZoom = event.timeStamp;
      const lines = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? 300 : 1;
      const travel = Math.max(-160, Math.min(160, event.deltaY * lines));
      // Trackpads report a pinch as small steps with Ctrl held.
      zoomRef.current(Math.exp(-travel * (event.ctrlKey ? 0.012 : 0.0032)), event.clientX, event.clientY);
    };

    const pan = (dx: number, dy: number) => {
      const scale = sizeRef.current / target.current.width;
      const { x, y, width: across } = target.current;
      steerRef.current(keepInside({ x: x - dx / scale, y: y - dy / scale, width: across }), 40);
    };

    let from: { x: number; y: number } | null = null;
    const handleMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      wasDragged.current = false;
      from = { x: event.clientX, y: event.clientY };
    };
    const handleMouseMove = (event: MouseEvent) => {
      if (!from) return;
      const dx = event.clientX - from.x;
      const dy = event.clientY - from.y;
      // A click is allowed to wobble.
      if (!wasDragged.current && Math.hypot(dx, dy) < 5) return;
      wasDragged.current = true;
      from = { x: event.clientX, y: event.clientY };
      pan(dx, dy);
    };
    const handleMouseUp = () => {
      from = null;
    };

    let touches: { x: number; y: number; spread: number; count: number } | null = null;
    const readTouches = (event: TouchEvent) => {
      const [a, b] = event.touches;
      if (!a) return null;
      return b
        ? {
            x: (a.clientX + b.clientX) / 2,
            y: (a.clientY + b.clientY) / 2,
            spread: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
            count: 2,
          }
        : { x: a.clientX, y: a.clientY, spread: 0, count: 1 };
    };
    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 1) wasDragged.current = false;
      touches = readTouches(event);
    };
    const handleTouchMove = (event: TouchEvent) => {
      const now = readTouches(event);
      if (!now || !touches) return;
      // One finger scrolls the page until there's somewhere to move to in here.
      if (now.count === 1 && isOut()) return;
      if (event.cancelable) event.preventDefault();
      if (now.count === touches.count) {
        const isStill = now.count === 1 && !wasDragged.current && Math.hypot(now.x - touches.x, now.y - touches.y) < 6;
        if (isStill) return;
        wasDragged.current = true;
        if (now.count === 2 && touches.spread > 0) zoomRef.current(now.spread / touches.spread, now.x, now.y);
        pan(now.x - touches.x, now.y - touches.y);
      }
      touches = now;
    };

    svg.addEventListener("wheel", handleWheel, { passive: false });
    svg.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    svg.addEventListener("touchstart", handleTouchStart, { passive: true });
    svg.addEventListener("touchmove", handleTouchMove, { passive: false });
    svg.addEventListener("touchend", handleTouchStartOrEnd, { passive: true });
    function handleTouchStartOrEnd(event: TouchEvent) {
      touches = readTouches(event);
    }
    return () => {
      svg.removeEventListener("wheel", handleWheel);
      svg.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      svg.removeEventListener("touchstart", handleTouchStart);
      svg.removeEventListener("touchmove", handleTouchMove);
      svg.removeEventListener("touchend", handleTouchStartOrEnd);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return;
      if (document.querySelector("[role=dialog], [role=menu]")) return;
      if (event.key === "+" || event.key === "=") zoomRef.current(BUTTON_ZOOM, undefined, undefined, TRAVEL);
      else if (event.key === "-") zoomRef.current(1 / BUTTON_ZOOM, undefined, undefined, TRAVEL);
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (!activeId) return;
    const circle = parts.current.get(activeId)?.circle;
    circle?.setAttribute("stroke-width", "3");
    return () => circle?.setAttribute("stroke-width", "1.25");
  }, [activeId, all]);

  // Clicks and hovers find their bubble by id, so moving around never renders all of them again.
  const nodeAt = (target: EventTarget): LensNode | null => {
    const key = target instanceof Element ? target.closest("[data-index]")?.getAttribute("data-index") : null;
    return key ? all[Number(key)].node : null;
  };

  const bubbles = useMemo(
    () =>
      all.map((bubble, index) => {
        const { node } = bubble;
        const color = palette[node.hue % palette.length];
        const isWhole = node.depth === 0;
        const { lines, fontSize } = fitLabel(node.label);
        const lineHeight = fontSize * 1.15;
        const top = (-(lines.length + 1) * lineHeight) / 2 + fontSize * 0.9;
        const [name] = wrapLabel(node.label, 26, 1);
        const line = (
          <textPath href={`#${id}-arc-${index}`} startOffset="50%">
            {name}
          </textPath>
        );
        return (
          <g
            key={node.id}
            data-index={index}
            data-bubble={isWhole ? undefined : node.label}
            style={{ display: "none" }}
          >
            <circle
              fill={isWhole ? "transparent" : `url(#${id}-${node.hue % palette.length})`}
              stroke={isWhole ? "var(--muted-foreground)" : color}
              strokeWidth={1.25}
              strokeDasharray={node.isGuess && !isWhole ? "3 4" : undefined}
            />
            {!isWhole && (
              <g data-label={fontSize} textAnchor="middle" fontSize={fontSize} className="pointer-events-none">
                <text className="fill-foreground font-medium">
                  {lines.map((text, row) => (
                    <tspan key={row} x={0} y={top + row * lineHeight}>
                      {text}
                    </tspan>
                  ))}
                  <tspan x={0} y={top + lines.length * lineHeight} fillOpacity={0.72} className="tabular-nums">
                    {formatWholeMoney(node.total)}
                  </tspan>
                </text>
              </g>
            )}
            {!isWhole && bubble.parts.length > 0 && (
              <>
                <path id={`${id}-arc-${index}`} fill="none" className="pointer-events-none" />
                {/* Along a curve each letter is drawn by itself, so the halo has to be
                    finished before any letter goes on top. */}
                <g data-arc="" fontSize={13} textAnchor="middle" className="pointer-events-none font-medium">
                  <text dy="0.32em" stroke="var(--background)" strokeWidth={5} strokeLinejoin="round">
                    {line}
                  </text>
                  <text dy="0.32em" className="fill-foreground">
                    {line}
                  </text>
                </g>
              </>
            )}
          </g>
        );
      }),
    [all, id, palette],
  );

  return (
    <div className="relative">
      <svg
        ref={svgRef}
        width={width}
        height={height}
        role="img"
        aria-label={`${focus.label}: ${focus.children
          .slice(0, 12)
          .map((child) => `${child.label} ${formatWholeMoney(child.total)}`)
          .join(", ")}`}
        className="block cursor-pointer select-none"
        style={{
          touchAction: isHome ? "pan-y" : "none",
          // Bubbles that run off the side fade out instead of being cut off.
          maskImage: isHome
            ? undefined
            : "linear-gradient(90deg, transparent, #000 28px calc(100% - 28px), transparent), linear-gradient(transparent, #000 28px calc(100% - 28px), transparent)",
          maskComposite: "intersect",
        }}
        onPointerMove={(event) => {
          if (event.pointerType !== "mouse") return;
          const node = nodeAt(event.target);
          const named = node && node.depth > 0 && node !== focus ? node : null;
          if (named?.id !== activeId) onActivate(named);
        }}
        onPointerLeave={() => onActivate(null)}
        onClick={(event) => {
          if (wasDragged.current) return;
          const node = nodeAt(event.target);
          // Around the parts, or beside the whole thing, means out.
          if (!node || node === focus || node.depth === 0) onLeave();
          else onOpen(node);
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
        {bubbles}
      </svg>
      <div className="absolute bottom-0 right-0 flex flex-col overflow-hidden rounded-xl border border-border bg-popover/90 backdrop-blur-sm">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Zoom in"
          title="Zoom in (+)"
          className="rounded-none pointer-coarse:size-11"
          onClick={() => zoomAt(BUTTON_ZOOM, undefined, undefined, TRAVEL)}
        >
          <Plus />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Zoom out"
          title="Zoom out (−)"
          className="rounded-none pointer-coarse:size-11"
          disabled={isHome}
          onClick={() => zoomAt(1 / BUTTON_ZOOM, undefined, undefined, TRAVEL)}
        >
          <Minus />
        </Button>
      </div>
    </div>
  );
}
