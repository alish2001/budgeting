"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { CELL, css, hash, mix, toRgb, toRgbFromCss, type Rgb } from "@/components/dashboard/simulation-field";


export interface Strand {
  id: string;
  /** Null for money without a job yet. */
  color: string | null;
  count: number;
  /** Where the bundle ends up, from the top of the labels. */
  middle: number;
}

interface ThreadFieldProps {
  strands: Strand[];
  lit: string[];
  /** Between two threads. */
  gap: number;
  contentWidth: number;
  className?: string;
}

/** Room above and below the labels, matching the canvas's own overhang. */
const OVERHANG = 24;

/** Income as a bundle of threads that part ways, each to what it pays for. */
export function ThreadField({ className, ...props }: ThreadFieldProps) {
  const reduceMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const goal = useRef(props);
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    goal.current = props;
    redraw.current();
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let width = 0;
    let height = 0;
    let frame = 0;
    let isVisible = true;
    let last = performance.now();
    let reveal = reduceMotion ? 1 : 0;
    /** Eased per bundle, so an edit re-weaves instead of redrawing. */
    const now = new Map<string, { count: number; middle: number; light: number; start: number }>();

    const settle = (pull: number) => {
      const { strands, lit } = goal.current;
      const total = strands.reduce((sum, strand) => sum + strand.count, 0);
      let before = 0;
      const seen = new Set<string>();
      for (const { id, count, middle } of strands) {
        const target = { count, middle, light: lit.includes(id) ? 1 : 0, start: before - total / 2 };
        const from = now.get(id) ?? { ...target, count: 0 };
        now.set(id, {
          count: from.count + (target.count - from.count) * pull,
          middle: from.middle + (target.middle - from.middle) * pull,
          light: from.light + (target.light - from.light) * pull,
          start: from.start + (target.start - from.start) * pull,
        });
        before += count;
        seen.add(id);
      }
      for (const id of now.keys()) if (!seen.has(id)) now.delete(id);
    };

    const draw = (time: number) => {
      const { strands, gap, contentWidth } = goal.current;
      const ink = toRgbFromCss(getComputedStyle(canvas).color);
      const isDark = ink[0] > 128;
      const left = (width - contentWidth) / 2;
      const end = left + contentWidth * (contentWidth < 640 ? 0.56 : 0.71);
      const center = height / 2;
      const steps = 44;
      const tone = (rgb: Rgb, share: number) => mix(ink, rgb, share);
      context.clearRect(0, 0, width, height);
      context.lineWidth = 1;

      strands.forEach((strand) => {
        const state = now.get(strand.id);
        if (!state) return;
        const rgb = strand.color ? toRgb(strand.color) : ink;
        const light = 0.14 + state.light * 0.86;
        const rest = strand.color ? 0.9 : 0.42;
        const gradient = context.createLinearGradient(0, 0, end, 0);
        gradient.addColorStop(0, css(tone(rgb, 0), 0));
        gradient.addColorStop(Math.max(0.01, (left / end) * 0.9), css(tone(rgb, 0.1), 0.3 * light));
        gradient.addColorStop(0.45, css(tone(rgb, 0.6), 0.55 * light));
        gradient.addColorStop(1, css(rgb, (isDark ? rest : rest + 0.1) * light));
        context.strokeStyle = gradient;

        const count = Math.ceil(state.count);
        const pathAt = (index: number, share: number) => {
          const from = center + (state.start + index) * gap * 0.8;
          const to = OVERHANG + state.middle + (index - (state.count - 1) / 2) * gap;
          const begin = (left / end) * 0.6;
          const along = Math.min(1, Math.max(0, (share - begin) / (1 - begin)));
          const ease = along * along * along * (along * (along * 6 - 15) + 10);
          const loose = Math.sin(along * Math.PI);
          // Threads don't lie perfectly flat while they're between places
          const stray = (hash(index, strand.id.length) - 0.5) * 9 * loose;
          const sway = reduceMotion ? 0 : Math.sin(time / 1900 + index * 0.21 + along * 5) * 2.4 * loose;
          return from + (to - from) * ease + stray + sway;
        };
        for (let index = 0; index < count; index += 1) {
          context.globalAlpha = Math.min(1, state.count - index);
          context.beginPath();
          const reach = Math.min(1, reveal * 1.25 - hash(index, 77) * 0.25);
          for (let step = 0; step <= steps * reach; step += 1) {
            context.lineTo((step / steps) * end, pathAt(index, step / steps));
          }
          context.stroke();
        }

        // A dollar or two, seen on its way
        if (!reduceMotion && reveal > 0.95) {
          const runs = Math.max(1, Math.round(count / 9));
          for (let run = 0; run < runs; run += 1) {
            const life = time / (3600 + hash(run, 5) * 2600) + hash(run, strand.id.length + 3);
            const turn = Math.floor(life);
            const share = 0.1 + (life - turn) * 0.9;
            const index = Math.floor(hash(run, turn) * count);
            context.globalAlpha = Math.sin((life - turn) * Math.PI) * light;
            context.fillStyle = css(tone(rgb, isDark ? 0.45 : 0.8));
            const x = Math.floor((share * end) / CELL) * CELL;
            context.fillRect(x, pathAt(index, x / end) - 1, CELL, CELL - 0.5);
          }
        }
        context.globalAlpha = state.light * reveal;
        context.fillStyle = css(rgb, strand.color ? 1 : 0.55);
        const tall = Math.max(3, state.count * gap);
        context.fillRect(end, OVERHANG + state.middle - tall / 2, 3, tall);
        context.globalAlpha = 1;
      });
    };

    const tick = (time: number) => {
      const passed = Math.min(50, time - last);
      last = time;
      settle(1 - Math.exp((-10 * passed) / 1000));
      reveal = Math.min(1, reveal + (1.02 - reveal) * (1 - Math.exp((-3.2 * passed) / 1000)));
      draw(time);
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (!isVisible || width === 0) return;
      if (reduceMotion) {
        settle(1);
        return draw(0);
      }
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    redraw.current = reduceMotion ? run : () => {};
    if (goal.current.strands.length > 0) settle(1);

    const resizing = new ResizeObserver(([{ contentRect }]) => {
      width = contentRect.width;
      height = contentRect.height;
      const density = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      context.setTransform(density, 0, 0, density, 0, 0);
      run();
    });
    const watching = new IntersectionObserver(([entry]) => {
      isVisible = entry.isIntersecting;
      run();
    });
    resizing.observe(canvas);
    watching.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resizing.disconnect();
      watching.disconnect();
      redraw.current = () => {};
    };
  }, [reduceMotion]);

  return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
}
