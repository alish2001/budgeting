"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { createLightLook, createWallLook, getLook } from "@/components/dashboard/field-looks";

const STRANDS = 22;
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

type Rgb = [number, number, number];

function toRgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

/** Whatever the theme's notation, as the canvas would paint it. */
function toRgbFromCss(color: string): Rgb {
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
    const trace = (blend: number, time: number) => {
      context.beginPath();
      const step = Math.max(6, width / 90);
      for (let x = 0; x <= width + step; x += step) {
        context.lineTo(x, pathAt(Math.min(1, x / width), blend, time));
      }
    };

    const look = getLook();
    const drawLook = look === "light" ? createLightLook() : look === "wall" ? createWallLook() : null;
    const draw = (time: number) => {
      if (drawLook) {
        const ink = toRgbFromCss(getComputedStyle(canvas).color);
        return drawLook({
          context, width, height, time, ink,
          rgb: now.rgb,
          certainty: now.certainty,
          isDark: ink[0] > 128,
          isStill: Boolean(reduceMotion),
          pathAt: (x, blend) => pathAt(x, blend, time),
        });
      }
      const color = `rgb(${now.rgb.map(Math.round).join(" ")})`;
      const ink = getComputedStyle(canvas).color;
      context.clearRect(0, 0, width, height);
      context.lineCap = "round";
      context.strokeStyle = color;

      context.lineWidth = 1;
      for (let strand = 1; strand < STRANDS; strand += 1) {
        const blend = strand / STRANDS;
        context.globalAlpha = 0.16 + blend * 0.34;
        trace(blend, time);
        context.stroke();
      }

      context.globalAlpha = 0.65;
      context.strokeStyle = ink;
      context.lineWidth = 1.5;
      context.setLineDash([2, 7]);
      trace(0, time);
      context.stroke();
      context.setLineDash([]);

      context.strokeStyle = color;
      // The glow gathers around the line as it gets surer
      trace(1, time);
      for (const [lineWidth, alpha] of [[44, 0.07], [22, 0.12], [11, 0.2]]) {
        context.lineWidth = lineWidth * (1.5 - now.certainty * 0.5);
        context.globalAlpha = alpha * (0.35 + now.certainty * 0.65);
        context.stroke();
      }
      context.globalAlpha = 1;
      context.lineWidth = 3;
      context.stroke();

      if (reduceMotion) return;
      // Money moving through time, along a few of the paths
      for (let index = 0; index < 7; index += 1) {
        const blend = index < 3 ? 1 : (index - 2) / 5;
        const x = (time / (5200 + index * 700) + index * 0.29) % 1;
        context.globalAlpha = Math.sin(x * Math.PI) * (index < 3 ? 1 : 0.55);
        context.fillStyle = index < 3 ? ink : color;
        context.beginPath();
        context.arc(x * width, pathAt(x, blend, time), index < 3 ? 3 : 2, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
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
