"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { CELL, hash, toRgbFromCss } from "@/components/dashboard/simulation-field";
import type { Arc, Rgb } from "@/lib/ring-shapes";

const MORPH = 720;
const QUICK = 480;
/** Each arc sets off a little after the one before. */
const STAGGER = 9;
/** The logo's width, as a share of the canvas. The rest is room for what comes off it. */
export const RING_SHARE = 0.88;
const TURN = Math.PI * 2;
const SPARKS = 34;

const ease = (value: number) => 1 - (1 - Math.min(1, Math.max(0, value))) ** 4;
const lerp = (from: number, to: number, share: number) => from + (to - from) * share;

/** One set of arcs that turns into the next: the logo, a month, a tree of years, two paths. */
export function RingCanvas({ shape, sway = 0, beat = 0, isQuick = false, className }: {
  shape: Arc[];
  /** How far the arcs drift by themselves, for a shape that's about not knowing. */
  sway?: number;
  /** How much a wave going round lifts the arcs, for a shape that keeps time. */
  beat?: number;
  /** Turns into the next shape all at once, for when it has somewhere to be. */
  isQuick?: boolean;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const goal = useRef({ shape, sway, beat, isQuick });
  const retarget = useRef<() => void>(() => {});

  useEffect(() => {
    goal.current = { shape, sway, beat, isQuick };
    retarget.current();
  }, [shape, sway, beat, isQuick]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const ink: Rgb = toRgbFromCss(getComputedStyle(canvas).color);
    let size = 0;
    let frame = 0;
    let startedAt = -Infinity;
    let from = goal.current.shape;
    let to = goal.current.shape;
    let drift = 0;
    let pulse = 0;
    let isRushed = false;

    const arcAt = (index: number, time: number): Arc => {
      const share = reduceMotion ? 1 : ease((time - startedAt - (isRushed ? 0 : index * STAGGER)) / (isRushed ? QUICK : MORPH));
      const before = from[index];
      const after = to[index];
      const color = (before.color ?? ink).map((channel, at) => lerp(channel, (after.color ?? ink)[at], share));
      return {
        x: lerp(before.x, after.x, share),
        y: lerp(before.y, after.y, share),
        radius: lerp(before.radius, after.radius, share),
        width: lerp(before.width, after.width, share),
        from: lerp(before.from, after.from, share),
        to: lerp(before.to, after.to, share),
        alpha: lerp(before.alpha, after.alpha, share),
        color: color as unknown as Rgb,
      };
    };

    const draw = (time: number) => {
      const unit = (size * RING_SHARE) / 2;
      const middle = size / 2;
      context.clearRect(0, 0, size, size);
      let outermost: Arc | null = null;
      const arcs = to.map((_, index) => arcAt(index, time));
      arcs.forEach((part, index) => {
        if (part.alpha < 0.01 || part.to <= part.from) return;
        // Like a hand sweeping round: each arc rises as it goes by, and settles after
        const since = (((time / 4200 - (part.from + part.to) / 2) % 1) + 1) % 1;
        const lift = index > 0 ? pulse * 0.07 * Math.exp(-since * 7) : 0;
        const wander = drift * Math.sin(time / 1500 + index * 0.45);
        context.beginPath();
        context.arc(
          middle + (part.x + wander) * unit,
          middle + (part.y + wander * 0.6) * unit,
          Math.max(0.5, (part.radius + lift / 2) * unit),
          (part.from - 0.25) * TURN,
          (part.to - 0.25) * TURN,
        );
        context.lineWidth = Math.max(1, (part.width + lift) * unit);
        context.strokeStyle = `rgb(${part.color!.map(Math.round).join(" ")} / ${part.alpha})`;
        context.stroke();
        if (!outermost || part.radius + part.width / 2 >= outermost.radius + outermost.width / 2) outermost = part;
      });
      if (reduceMotion || !outermost) return;

      // Data coming off the edge, in the colour of whatever it left
      const seconds = time / 1000;
      const edge: Arc = outermost;
      const rim = edge.radius + edge.width / 2;
      const onRim = arcs.filter((part) => part.alpha > 0.3 && part.radius + part.width / 2 > rim - 0.02);
      for (let index = 0; index < SPARKS; index += 1) {
        const life = seconds / (2 + hash(index, 1) * 3) + hash(index, 2);
        const turn = Math.floor(life);
        const age = life - turn;
        const angle = hash(index, turn + 7);
        const source = onRim.find((part) => angle >= part.from && angle <= part.to);
        if (!source) continue;
        const reach = (rim + age * (0.05 + hash(index, 4) * 0.14)) * unit;
        const x = middle + source.x * unit + Math.sin(angle * TURN) * reach;
        const y = middle + source.y * unit - Math.cos(angle * TURN) * reach;
        context.fillStyle = `rgb(${source.color!.map(Math.round).join(" ")} / ${Math.sin(age * Math.PI) * 0.8})`;
        context.fillRect(Math.floor(x / CELL) * CELL, Math.floor(y / CELL) * CELL, CELL - 0.5, CELL - 0.5);
      }
    };

    const tick = (time: number) => {
      drift += (goal.current.sway - drift) * 0.06;
      pulse += (goal.current.beat - pulse) * 0.06;
      draw(time);
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (size === 0) return;
      // At once, so there's never a frame without it
      draw(reduceMotion ? 0 : performance.now());
      if (!reduceMotion) frame = requestAnimationFrame(tick);
    };
    retarget.current = () => {
      const time = performance.now();
      // From wherever it is, so changing your mind halfway stays smooth
      from = to.map((_, index) => arcAt(index, time));
      to = goal.current.shape;
      isRushed = goal.current.isQuick;
      startedAt = time;
      if (reduceMotion) draw(0);
    };

    const resizing = new ResizeObserver(([{ contentRect }]) => {
      size = Math.min(contentRect.width, contentRect.height);
      const density = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(size * density);
      canvas.height = Math.round(size * density);
      context.setTransform(density, 0, 0, density, 0, 0);
      run();
    });
    resizing.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resizing.disconnect();
      retarget.current = () => {};
    };
  }, [reduceMotion]);

  return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
}
