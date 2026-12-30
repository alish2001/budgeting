"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { hash, type Layout, type Mark } from "@/lib/wrapped/layout";

export type Rgb = [number, number, number];

const TRAVEL = 900;
const QUICK = 220;
/** Bands wait until the squares under them are in place. */
const BANDS_AFTER = 1250;

export function toRgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

const inOut = (share: number) => (share < 0.5 ? 4 * share ** 3 : 1 - (-2 * share + 2) ** 3 / 2);
const out = (share: number) => 1 - (1 - share) ** 3;
const clamp = (share: number) => Math.min(1, Math.max(0, share));

function blend(from: Mark, to: Mark, share: number): Mark {
  if (share >= 1) return to;
  if (share <= 0) return from;
  const go = (key: keyof Mark) => from[key] + (to[key] - from[key]) * share;
  return {
    x: go("x"), y: go("y"), width: go("width"), height: go("height"),
    turn: go("turn"), round: go("round"), alpha: go("alpha"), tint: go("tint"),
  };
}

/** A square in its colour, a little lighter or darker than the next one so a pile has grain. */
export function paintMark(context: CanvasRenderingContext2D, given: Mark, color: Rgb, ink: Rgb, seed: number) {
  const { x, y, width, height, turn, round, alpha, tint } = given;
  if (alpha < 0.01 || width <= 0 || height <= 0) return;
  const shade = tint * (hash(seed, 41) - 0.5) * 34;
  const channel = (at: number) => Math.round(ink[at] + (color[at] - ink[at]) * tint + shade);
  context.globalAlpha = alpha;
  context.fillStyle = `rgb(${channel(0)} ${channel(1)} ${channel(2)})`;
  if (turn !== 0) {
    context.save();
    context.translate(x, y);
    context.rotate(turn);
    context.fillRect(-width / 2, -height / 2, width, height);
    context.restore();
  } else if (round > 0.02) {
    context.beginPath();
    context.roundRect(x - width / 2, y - height / 2, width, height, (Math.min(width, height) / 2) * round);
    context.fill();
  } else {
    context.fillRect(x - width / 2, y - height / 2, width, height);
  }
}

/** Every purchase of the year as a square that travels from one scene's place to the next. */
export function WrappedField({ layout, live, isQuick, colors, bandColor, onTop, className }: {
  layout: Layout | null;
  /** For a scene that never settles. Replaces the layout's squares, by the second. */
  live?: (time: number) => Mark[];
  /** Only looking around within a scene, so don't make a journey of it. */
  isQuick: boolean;
  colors: Rgb[];
  bandColor: string;
  /** Drawn over the others. */
  onTop: number | null;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engine = useRef<{ show: (next: Goal) => void } | null>(null);
  const goal = useRef<Goal | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let frame = 0;
    let width = 0;
    let height = 0;
    let startedAt = 0;
    let now: Goal | null = null;
    let from: Mark[] = [];
    let shown: Mark[] = [];

    const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const readColor = (color: string): Rgb => {
      probe.fillStyle = color;
      probe.fillRect(0, 0, 1, 1);
      const [red, green, blue] = probe.getImageData(0, 0, 1, 1).data;
      return [red, green, blue];
    };
    let ink: Rgb = [0, 0, 0];
    const readTheme = () => {
      ink = readColor(getComputedStyle(canvas).color);
    };

    const delayOf = (index: number) => {
      if (!now || now.isQuick) return 0;
      return now.layout.delays?.[index] ?? hash(index, 51) * 420;
    };

    const draw = (time: number) => {
      if (!now) return;
      const { layout, live, isQuick, colors, bandColor, onTop } = now;
      const targets = live && !reduceMotion ? live(time / 1000) : layout.marks;
      const passed = reduceMotion ? Infinity : time - startedAt;
      const lasts = isQuick ? QUICK : TRAVEL;
      const ease = isQuick ? out : inOut;
      let isMoving = Boolean(live) && !reduceMotion;
      shown = targets.map((target, index) => {
        const share = clamp((passed - delayOf(index)) / lasts);
        if (share < 1) isMoving = true;
        return blend(from[index] ?? target, target, ease(share));
      });
      context.clearRect(0, 0, width, height);
      shown.forEach((given, index) => {
        if (index !== onTop) paintMark(context, given, colors[index], ink, index);
      });
      if (onTop !== null && shown[onTop]) paintMark(context, shown[onTop], colors[onTop], ink, onTop);
      if (layout.bands) {
        const share = clamp((passed - BANDS_AFTER) / 300);
        if (share < 1) isMoving = true;
        context.globalAlpha = share;
        context.fillStyle = bandColor;
        for (const band of layout.bands) context.fillRect(band.x, band.y, band.width, band.height);
      }
      context.globalAlpha = 1;
      frame = isMoving ? requestAnimationFrame(draw) : 0;
    };
    const wake = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };

    engine.current = {
      show: (next) => {
        // From wherever they are, so leaving halfway stays smooth
        const isSameYear = now?.colors === next.colors;
        from = isSameYear ? shown : next.layout.marks.map((target) => ({ ...target, alpha: 0 }));
        now = next;
        startedAt = performance.now();
        wake();
      },
    };
    readTheme();
    if (goal.current) engine.current.show(goal.current);

    const resizing = new ResizeObserver(([{ contentRect }]) => {
      width = contentRect.width;
      height = contentRect.height;
      const density = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      context.setTransform(density, 0, 0, density, 0, 0);
      wake();
    });
    resizing.observe(canvas);
    const theming = new MutationObserver(() => {
      readTheme();
      wake();
    });
    theming.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-design-language"] });
    return () => {
      cancelAnimationFrame(frame);
      resizing.disconnect();
      theming.disconnect();
      engine.current = null;
    };
  }, [reduceMotion]);

  useEffect(() => {
    if (!layout) return;
    goal.current = { layout, live, isQuick, colors, bandColor, onTop };
    engine.current?.show(goal.current);
    // isQuick only says how to get to this layout, so it doesn't set off a new trip
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, live, colors, bandColor, onTop]);

  return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
}

interface Goal {
  layout: Layout;
  live?: (time: number) => Mark[];
  isQuick: boolean;
  colors: Rgb[];
  bandColor: string;
  onTop: number | null;
}
