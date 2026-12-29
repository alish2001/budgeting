"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import type { Purchase } from "@/lib/play/ledger";
import type { Spot } from "@/lib/play/split";

export interface Dot extends Spot {
  color: string;
}

interface Body extends Dot {
  vx: number;
  vy: number;
  rgb: [number, number, number];
}

const toRgb = (hex: string) => (hex.slice(1).match(/../g) ?? []).map((pair) => parseInt(pair, 16)) as [number, number, number];

/** Every purchase as a dot that flies to its place. Bigger dots are heavier, so they set off slower. */
export function Dots({
  purchases,
  places,
  selected,
  width,
  height,
  onPick,
}: {
  purchases: Purchase[];
  /** By purchase id. The ones without a place shrink away. */
  places: Map<string, Dot>;
  selected: string | null;
  width: number;
  height: number;
  onPick: (id: string | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bodiesRef = useRef(new Map<string, Body>());
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || width === 0) return;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const bodies = bodiesRef.current;
    const ink = getComputedStyle(canvas).color;

    for (const { id } of purchases) {
      const place = places.get(id);
      if (!bodies.has(id) && place) {
        bodies.set(id, { ...place, x: width / 2, y: height / 2, r: 0, vx: 0, vy: 0, rgb: toRgb(place.color) });
      }
    }

    let frame = 0;
    let last = performance.now();
    const draw = (now: number) => {
      const seconds = Math.min(0.032, (now - last) / 1000);
      last = now;
      let isMoving = false;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      for (const [id, body] of bodies) {
        const place = places.get(id);
        const goal = place ?? { x: body.x, y: body.y, r: 0, color: body.color };
        const rgb = toRgb(goal.color);
        if (reduceMotion) {
          Object.assign(body, { x: goal.x, y: goal.y, r: goal.r, rgb });
        } else {
          const pull = 95 - Math.min(45, goal.r * 0.9);
          const drag = 15.5;
          body.vx += ((goal.x - body.x) * pull - body.vx * drag) * seconds;
          body.vy += ((goal.y - body.y) * pull - body.vy * drag) * seconds;
          body.x += body.vx * seconds;
          body.y += body.vy * seconds;
          const ease = 1 - Math.exp(-8 * seconds);
          body.r += (goal.r - body.r) * ease;
          body.rgb = body.rgb.map((channel, index) => channel + (rgb[index] - channel) * ease) as Body["rgb"];
          if (Math.abs(goal.x - body.x) + Math.abs(goal.y - body.y) > 0.15 || Math.abs(goal.r - body.r) > 0.05 || Math.abs(body.vx) + Math.abs(body.vy) > 1) isMoving = true;
        }
        body.color = goal.color;
        if (body.r < 0.1) continue;
        context.globalAlpha = selected && selected !== id ? 0.4 : 1;
        context.fillStyle = `rgb(${body.rgb.map(Math.round).join(" ")})`;
        context.beginPath();
        context.arc(body.x, body.y, body.r, 0, Math.PI * 2);
        context.fill();
        if (selected === id) {
          context.lineWidth = 2;
          context.strokeStyle = ink;
          context.beginPath();
          context.arc(body.x, body.y, body.r + 3, 0, Math.PI * 2);
          context.stroke();
        }
      }
      if (isMoving) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [purchases, places, selected, width, height, reduceMotion]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 cursor-pointer text-foreground"
      style={{ width, height }}
      onClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const x = event.clientX - bounds.left;
        const y = event.clientY - bounds.top;
        let nearest: string | null = null;
        // Small ones need some give for a finger
        let closest = 14;
        for (const [id, place] of places) {
          const away = Math.hypot(place.x - x, place.y - y) - place.r;
          if (away < closest) [nearest, closest] = [id, away];
        }
        onPick(nearest === selected ? null : nearest);
      }}
    />
  );
}
