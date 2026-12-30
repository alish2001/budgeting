"use client";

import { useEffect, useRef } from "react";
import { drawLens } from "@/lib/assistant/lens-art";
import { readStage } from "@/lib/assistant/stage";
import { cn } from "@/lib/utils";
import "@/components/assistant/eye.css";

export type Mood = "idle" | "listening" | "thinking" | "working" | "asking";

/** `speed` turns the plates, `zoom` closes the aperture, `energy` is what falls behind the glass. */
const MOODS: Record<Mood, { speed: number; zoom: number; energy: number; opal: number }> = {
  idle: { speed: 0.35, zoom: 0.3, energy: 0, opal: 1 },
  listening: { speed: 0.6, zoom: 0.08, energy: 0.35, opal: 1.8 },
  thinking: { speed: 2.2, zoom: 0.45, energy: 0.8, opal: 6 },
  working: { speed: 3.6, zoom: 0.92, energy: 1, opal: 11 },
  asking: { speed: 0.35, zoom: 0, energy: 0.1, opal: 1 },
};
/** Resting, it only needs this many pictures a second. */
const IDLE_FPS = 30;

/** How loud it is, 0 to 1, for as long as someone is talking. */
export const hearing = { level: 0 };

/**
 * The assistant's eye: opal around a lens. Behind the glass is the wall of light from Lab,
 * in front of it the O's segments turn on their orbits, and an aperture opens and closes
 * around the pupil. It zooms in to work, hunts for focus while it thinks, and opens wide
 * to ask. It looks at whatever is being changed on the page, and otherwise at the pointer.
 * The size comes from `font-size`.
 */
export function Eye({ mood, className, style }: { mood: Mood; className?: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const goal = useRef(mood);
  const redraw = useRef<() => void>(() => {});

  // Speeding up what's already turning, so it never jumps
  useEffect(() => {
    goal.current = mood;
    ref.current?.querySelectorAll(".eye-spin, .eye-spin-back").forEach((part) =>
      part.getAnimations().forEach((animation) => animation.updatePlaybackRate(MOODS[mood].opal)));
    redraw.current();
  }, [mood]);

  useEffect(() => {
    const eye = ref.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!eye || !canvas || !context) return;
    const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let last = 0;
    let size = 0;
    let isVisible = true;
    let pointer: { x: number; y: number } | null = null;
    const look = { x: 0, y: 0, zoom: MOODS[goal.current].zoom, turn: 0, energy: 0 };
    let speed = 0;
    let zoomSpeed = 0;

    const findGaze = (now: number) => {
      const box = eye.getBoundingClientRect();
      const { target } = readStage();
      const seen = target ? document.querySelector(target)?.getBoundingClientRect() : null;
      if (!seen && goal.current === "thinking") return { x: Math.sin(now / 520) * 0.85, y: -0.6 + Math.sin(now / 340) * 0.25 };
      const at = seen ? { x: seen.left + Math.min(seen.width / 2, 120), y: seen.top + seen.height / 2 } : pointer;
      if (!at) return { x: 0, y: 0 };
      const dx = at.x - (box.left + box.width / 2);
      const dy = at.y - (box.top + box.height / 2);
      const distance = Math.hypot(dx, dy) || 1;
      // Nearby things only need a glance
      const share = Math.min(1, distance / 160) / distance;
      return { x: dx * share, y: dy * share };
    };

    const draw = (now: number) => {
      const density = canvas.width / Math.max(1, size);
      context.setTransform(density, 0, 0, density, 0, 0);
      drawLens(context, size, look, now);
    };
    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      const isQuiet = goal.current === "idle" && !readStage().target;
      if (isQuiet && now - last < 1000 / IDLE_FPS - 2) return;
      const seconds = Math.min(0.05, (now - last) / 1000);
      last = now;
      const { speed: wantedSpeed, zoom, energy } = MOODS[goal.current];
      const pull = 1 - Math.exp(-9 * seconds);
      const gaze = findGaze(now);
      look.x += (gaze.x - look.x) * pull;
      look.y += (gaze.y - look.y) * pull;
      look.energy += (energy - look.energy) * pull;
      speed += (wantedSpeed - speed) * pull;
      look.turn += speed * seconds;
      // Hunting for focus: in, past it, and back out in steps
      const hunt = goal.current === "thinking" ? 0.42 * Math.sign(Math.sin(now / 430)) * Math.abs(Math.sin(now / 430)) ** 0.4 : 0;
      const wanted = Math.max(-0.05, zoom + hunt - (goal.current === "listening" ? hearing.level * 0.5 - 0.3 : 0));
      // A little spring, the way a lens motor overshoots
      zoomSpeed += ((wanted - look.zoom) * 190 - zoomSpeed * 19) * seconds;
      look.zoom = Math.max(-0.08, Math.min(1.05, look.zoom + zoomSpeed * seconds));
      draw(now);
    };
    const still = () => {
      const { zoom } = MOODS[goal.current];
      look.zoom = zoom;
      if (size > 0) draw(0);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (!isVisible || size === 0) return;
      if (isStill) return still();
      frame = requestAnimationFrame(step);
    };
    redraw.current = isStill ? still : () => {};

    const handleMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
    };
    const resizing = new ResizeObserver(([{ contentRect }]) => {
      size = contentRect.width;
      canvas.width = canvas.height = Math.round(size * Math.min(3, Math.max(2, window.devicePixelRatio || 1)));
      run();
    });
    const watching = new IntersectionObserver(([entry]) => {
      isVisible = entry.isIntersecting;
      run();
    });
    resizing.observe(canvas);
    watching.observe(canvas);
    window.addEventListener("pointermove", handleMove, { passive: true });
    window.addEventListener("pointerdown", handleMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      resizing.disconnect();
      watching.disconnect();
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerdown", handleMove);
      redraw.current = () => {};
    };
  }, []);

  return (
    <span ref={ref} aria-hidden="true" data-mood={mood} className={cn("eye", className)} style={style}>
      <i className="eye-halo eye-spin" />
      <i className="eye-opal">
        <i className="eye-swirl eye-spin" />
        <i className="eye-swirl eye-spin-back" />
      </i>
      <i className="eye-sheen" />
      <i className="eye-lens">
        <canvas ref={canvasRef} className="eye-art" />
        <i className="eye-shine" />
      </i>
    </span>
  );
}
