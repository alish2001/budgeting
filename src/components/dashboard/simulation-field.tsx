"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";

const STRANDS = 20;
/** Side of a spark. They sit on a grid, like cells on a screen. */
export const CELL = 3;
/** Of the height: how far the furthest what-if can bend away. */
const REACH = 0.4;

export interface Bend {
  /** From -1 (far behind the plan) to 1 (far ahead). */
  gap: number;
  /** Where the two part, from 0 (now) to 1 (the end). */
  split: number;
}

export const NO_BEND: Bend = { gap: 0, split: 0.12 };

/**
 * How far to bend for a difference. Small ones are drawn larger than life, or
 * a mattress would vanish next to ten years of net worth. The exact figures are
 * always written out, and the charts are to scale.
 */
export function getBend(difference: number, planned: number, start: number, months: number): Bend {
  const share = Math.min(1, Math.abs(difference) / Math.max(1, Math.abs(planned)));
  return {
    gap: Math.round(difference) === 0 ? 0 : Math.sign(difference) * share ** 0.35,
    split: Math.min(0.7, Math.max(NO_BEND.split, start / months)),
  };
}

export type Rgb = [number, number, number];

export function toRgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

export function mix(from: Rgb, to: Rgb, share: number): Rgb {
  return from.map((channel, index) => channel + (to[index] - channel) * share) as Rgb;
}

export const css = (rgb: Rgb, alpha = 1) => `rgb(${rgb.map(Math.round).join(" ")} / ${alpha})`;

/** From 0 to 1, always the same for the same pair. */
export function hash(a: number, b: number): number {
  let value = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

/** Whatever the theme's notation, as the canvas would paint it. */
export function toRgbFromCss(color: string): Rgb {
  const context = (inkContext ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })!);
  if (inkCache.has(color)) return inkCache.get(color)!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  inkCache.set(color, [red, green, blue]);
  return [red, green, blue];
}
let inkContext: CanvasRenderingContext2D | null = null;
const inkCache = new Map<string, Rgb>();

/** The plan and the what-if as a stream of possible paths, bending apart. */
export function SimulationField({
  bend: { gap, split },
  color,
  certainty = 1,
  className,
}: {
  bend: Bend;
  /** As #rrggbb, so it can blend into the next one. */
  color: string;
  /** From 0, when anything could happen, to 1, when the paths have closed in. */
  certainty?: number;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const goal = useRef({ gap, split, color, certainty });
  // Lets a still picture redraw when what it shows changes
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    goal.current = { gap, split, color, certainty };
    redraw.current();
  }, [gap, split, color, certainty]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    let width = 0;
    let height = 0;
    let frame = 0;
    let isVisible = true;
    let last = performance.now();
    const now = {
      gap: reduceMotion ? goal.current.gap : 0,
      split: goal.current.split,
      certainty: goal.current.certainty,
      rgb: toRgb(goal.current.color),
    };

    const planAt = (x: number) => height * (0.86 - 0.42 * x ** 1.7);
    const pathAt = (x: number, blend: number, time: number) => {
      const past = Math.max(0, (x - now.split) / (1 - now.split));
      const spread = 1 - Math.abs(blend * 2 - 1);
      const sway = reduceMotion ? 0 : Math.sin(time / 1600 + x * 5 + blend * 9) * spread * past * (7 + (1 - now.certainty) * 12);
      // Strays fan out to both sides while there is little to go on
      const stray = Math.sin(blend * STRANDS * 2.4) * (1 - now.certainty) ** 1.4 * past ** 1.2;
      return planAt(x) - blend * now.gap * height * REACH * past ** 1.35 + sway + (spread > 0 ? stray * height * 0.34 : 0);
    };
    const trace = (blend: number, time: number, start = 0, end = 1) => {
      context.beginPath();
      for (let step = 0; step <= 90; step += 1) {
        const x = start + ((end - start) * step) / 90;
        context.lineTo(x * width, pathAt(x, blend, time));
      }
    };
    /** Colour that comes up from the left, where everything is still known. */
    const across = (rgb: Rgb, from: number, to: number) => {
      const gradient = context.createLinearGradient(0, 0, width, 0);
      gradient.addColorStop(0, css(rgb, from));
      gradient.addColorStop(1, css(rgb, to));
      return gradient;
    };

    /** Light hanging from the line in soft folds. */
    const drawCurtain = (time: number, isDark: boolean) => {
      const light = context.createLinearGradient(0, 0, 0, 1);
      const strength = (isDark ? 0.5 : 0.32) * (0.45 + now.certainty * 0.55);
      light.addColorStop(0, css(now.rgb, strength));
      light.addColorStop(0.3, css(now.rgb, strength * 0.36));
      light.addColorStop(1, css(now.rgb, 0));
      context.fillStyle = light;
      const thick = 2;
      for (let left = 0; left < width; left += thick) {
        const x = left / width;
        const top = pathAt(x, 1, time);
        const fold =
          0.5 + 0.28 * Math.sin(left / 47 + time / 2300) + 0.22 * Math.sin(left / 17 - time / 1700);
        const deep = Math.min(height - top, height * (0.12 + 0.34 * fold) * (0.5 + 0.5 * x));
        if (deep <= 1) continue;
        context.save();
        context.globalAlpha = (0.5 + 0.5 * fold) * Math.min(1, 0.25 + x * 1.5);
        context.translate(left, top);
        context.scale(1, deep);
        context.fillRect(0, 0, thick, 1);
        context.restore();
      }
      // Threads of data in the light, a few of them long
      const thread = context.createLinearGradient(0, 0, 0, 1);
      thread.addColorStop(0, css(now.rgb, isDark ? 0.95 : 0.8));
      thread.addColorStop(1, css(now.rgb, 0));
      context.fillStyle = thread;
      for (let column = 0; column * CELL < width; column += 1) {
        const size = hash(column, 21);
        if (size < 0.4) continue;
        const x = (column * CELL) / width;
        const top = pathAt(x, 1, time);
        const pulse = 0.65 + 0.35 * Math.sin(time / (500 + size * 1400) + column * 2.4);
        const long = Math.min(height - top, height * (0.03 + 0.36 * ((size - 0.4) / 0.6) ** 3) * (0.3 + 0.7 * x) * (0.7 + 0.3 * pulse));
        if (long <= 1) continue;
        context.save();
        context.globalAlpha = pulse * (0.25 + now.certainty * 0.45) * Math.min(1, x * 2.5);
        context.translate(column * CELL, top);
        context.scale(1, long);
        context.fillRect(0, 0, 1, 1);
        context.restore();
      }
    };

    const spark = (x: number, y: number, alpha: number) => {
      if (alpha <= 0.02) return;
      context.globalAlpha = Math.min(1, alpha);
      context.fillRect(Math.floor(x / CELL) * CELL, Math.floor(y / CELL) * CELL, CELL - 0.5, CELL - 0.5);
    };
    /** A little data breaking off: down from the line, and along the other paths. */
    const drawSparks = (time: number, bright: Rgb) => {
      const seconds = time / 1000;
      const count = Math.round(Math.min(150, 36 + width / 10));
      for (let index = 0; index < count; index += 1) {
        const life = seconds / (2.2 + hash(index, 1) * 3) + hash(index, 2);
        const turn = Math.floor(life);
        const age = life - turn;
        // Gathers towards the far end, where the paths have come apart
        const x = hash(index, turn + 10) ** 0.6;
        const glow = Math.sin(age * Math.PI) * (hash(index, Math.floor(seconds * 9)) > 0.15 ? 1 : 0.3);
        context.fillStyle = css(index % 4 === 0 ? bright : now.rgb);
        if (index % 3 === 0) {
          const along = (x + age * 0.12) % 1;
          spark(along * width, pathAt(along, 0.15 + hash(index, 3) * 0.75, time), glow * 0.8);
        } else {
          const y = pathAt(x, 1, time) + age * height * (0.08 + hash(index, 4) * 0.24);
          for (let tail = 0; tail < 4; tail += 1) spark(x * width, y - tail * CELL, glow * 0.85 * 0.55 ** tail);
        }
      }
      context.globalAlpha = 1;
    };

    /** Now and then a few slices slip sideways, for a blink. */
    const drawGlitch = (time: number) => {
      const beat = Math.floor(time / 4200);
      const into = time - beat * 4200;
      if (into > 130) return;
      const density = canvas.width / width;
      for (let slice = 0; slice < 3; slice += 1) {
        const x = 0.35 + hash(beat, slice) * 0.6;
        const top = Math.floor(pathAt(x, hash(beat, slice + 5), time) / CELL) * CELL;
        const tall = CELL * (1 + Math.floor(hash(beat, slice + 9) * 4));
        const slip = Math.round((hash(beat + Math.floor(into / 45), slice + 13) - 0.5) * 8) * CELL;
        if (top < 0 || top + tall > height) continue;
        const from = [0, Math.round(top * density), canvas.width, Math.round(tall * density)] as const;
        context.globalAlpha = 0.8;
        context.drawImage(canvas, ...from, slip, top, width, tall);
      }
      context.globalAlpha = 1;
    };

    const draw = (time: number) => {
      const ink = toRgbFromCss(getComputedStyle(canvas).color);
      const isDark = ink[0] > 128;
      const bright = mix(now.rgb, ink, isDark ? 0.75 : 0.45);
      context.clearRect(0, 0, width, height);
      context.lineCap = "round";
      drawCurtain(time, isDark);

      context.lineWidth = 1;
      for (let strand = 1; strand < STRANDS; strand += 1) {
        const blend = strand / STRANDS;
        context.strokeStyle = across(now.rgb, 0.05, 0.22 + blend * 0.4);
        trace(blend, time);
        context.stroke();
      }

      context.strokeStyle = css(ink, 0.6);
      context.lineWidth = 1.5;
      context.setLineDash([1, 7]);
      trace(0, time);
      context.stroke();
      context.setLineDash([]);

      if (!reduceMotion) drawSparks(time, bright);

      context.strokeStyle = across(now.rgb, 0.4, 1);
      context.lineWidth = 2.5;
      trace(1, time);
      context.stroke();
      if (reduceMotion) return;

      // A glint runs along the line now and then
      const at = ((time / 5200) % 1) * 1.6 - 0.3;
      const from = Math.max(0, at - 0.2);
      const to = Math.min(1, at + 0.02);
      if (to > from) {
        const glint = context.createLinearGradient((at - 0.2) * width, 0, (at + 0.02) * width, 0);
        glint.addColorStop(0, css(bright, 0));
        glint.addColorStop(0.88, css(bright, 1));
        glint.addColorStop(1, css(bright, 0));
        context.strokeStyle = glint;
        trace(1, time, from, to);
        context.stroke();
      }
      drawGlitch(time);
    };

    const tick = (time: number) => {
      const pull = 1 - Math.exp((-6 * Math.min(50, time - last)) / 1000);
      last = time;
      now.gap += (goal.current.gap - now.gap) * pull;
      now.split += (goal.current.split - now.split) * pull;
      now.certainty += (goal.current.certainty - now.certainty) * pull * 0.6;
      const target = toRgb(goal.current.color);
      now.rgb = now.rgb.map((channel, index) => channel + (target[index] - channel) * pull) as Rgb;
      draw(time);
      frame = requestAnimationFrame(tick);
    };
    const still = () => {
      Object.assign(now, { gap: goal.current.gap, split: goal.current.split, certainty: goal.current.certainty, rgb: toRgb(goal.current.color) });
      draw(0);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (!isVisible || width === 0) return;
      if (reduceMotion) return still();
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    redraw.current = reduceMotion ? run : () => {};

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
