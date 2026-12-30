"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { startEye, type EyeMood } from "@/components/assistant/eye-engine";
import { cn } from "@/lib/utils";

export type { EyeMood };

const isBusy = (mood: EyeMood) => mood === "thinking" || mood === "working";

/** The assistant: an opal ball around a lens. Only a picture, so whatever holds it takes the taps and the name. */
export function AssistantEye({ mood = "resting", look = null, level = 0, size = 64, className }: {
  mood?: EyeMood;
  /** What to look at, in viewport pixels. With nothing to look at, it glances around by itself. */
  look?: { x: number; y: number } | null;
  /** How loud it is, from 0 to 1. Only used while listening. */
  level?: number;
  /** Across, in pixels. */
  size?: number;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const eye = useRef<ReturnType<typeof startEye>>(null);
  const state = useRef({ mood, look, level });

  useEffect(() => {
    state.current = { mood, look, level };
    eye.current?.set(state.current);
  }, [mood, look, level]);

  useEffect(() => {
    if (!canvasRef.current) return;
    const started = startEye(canvasRef.current, Boolean(reduceMotion), state.current);
    eye.current = started;
    return () => started.stop();
  }, [reduceMotion]);

  return (
    <span aria-hidden="true" className={cn("relative isolate block shrink-0 rounded-full", className)} style={{ width: size, height: size }}>
      <span
        className={cn("absolute -inset-[8%] -z-10 rounded-full transition-opacity duration-500", isBusy(mood) ? "opacity-70" : "opacity-0")}
        style={{
          background: "conic-gradient(#ff547c, #ff9242, #ffd652, #48e29e, #2cc8ff, #627aff, #bc62ff, #ff62c4, #ff547c)",
          filter: `blur(${size * 0.08}px)`,
        }}
      />
      <canvas ref={canvasRef} className="block size-full rounded-full shadow-[0_2px_10px_rgb(0_0_0/0.28)]" />
    </span>
  );
}
