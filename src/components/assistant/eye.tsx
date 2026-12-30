"use client";

import { useEffect, useRef } from "react";
import { readStage } from "@/lib/assistant/stage";
import { cn } from "@/lib/utils";

export type Mood = "idle" | "listening" | "thinking" | "working" | "asking";

/** How far the eye can turn, in shares of the ring's radius. */
const REACH = 0.17;

/**
 * The O with an eye in it. The two rings are the logo's; the inner one is the iris now.
 * It looks at whatever is being changed on the page, and otherwise at the pointer.
 */
export function Eye({ mood, className }: { mood: Mood; className?: string }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const irisRef = useRef<SVGGElement>(null);
  const pupilRef = useRef<SVGGElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let pointer: { x: number; y: number } | null = null;
    const at = { x: 0, y: 0 };

    const findGoal = () => {
      const { target } = readStage();
      const box = target ? document.querySelector(target)?.getBoundingClientRect() : null;
      return box ? { x: box.left + Math.min(box.width / 2, 120), y: box.top + box.height / 2 } : pointer;
    };
    const step = () => {
      frame = 0;
      const box = svgRef.current?.getBoundingClientRect();
      if (!box) return;
      const goal = findGoal();
      const dx = goal ? goal.x - (box.left + box.width / 2) : 0;
      const dy = goal ? goal.y - (box.top + box.height / 2) : 0;
      const distance = Math.hypot(dx, dy) || 1;
      // Nearby things only need a glance
      const turn = REACH * Math.min(1, distance / 160);
      at.x += ((dx / distance) * turn - at.x) * 0.22;
      at.y += ((dy / distance) * turn - at.y) * 0.22;
      irisRef.current?.setAttribute("transform", `translate(${at.x} ${at.y})`);
      // The pupil goes a little further than the iris, which makes it round
      pupilRef.current?.setAttribute("transform", `translate(${at.x * 0.45} ${at.y * 0.45})`);
      const isThere = Math.hypot((dx / distance) * turn - at.x, (dy / distance) * turn - at.y) < 0.002;
      if (!isThere || readStage().target) frame = requestAnimationFrame(step);
    };
    const wake = () => {
      frame ||= requestAnimationFrame(step);
    };
    const handleMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
      wake();
    };
    const timer = window.setInterval(() => readStage().target && wake(), 200);
    window.addEventListener("pointermove", handleMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.clearInterval(timer);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <svg ref={svgRef} viewBox="-1 -1 2 2" aria-hidden="true" data-mood={mood} className={cn("assistant-eye overflow-visible", className)}>
      <circle r={0.62} className="fill-card" />
      <g className="assistant-eye-ring">
        <circle
          r={0.805}
          pathLength={1}
          fill="none"
          stroke="var(--assistant)"
          strokeWidth={0.39}
          strokeDasharray="0.93 0.07"
          transform="rotate(-90)"
        />
      </g>
      <g className="assistant-eye-lid">
        <g ref={irisRef}>
          <circle r={0.36} fill="none" stroke="var(--assistant)" strokeWidth={0.1} />
          <g ref={pupilRef}>
            <circle r={0.215} className="assistant-eye-pupil fill-foreground" />
            <circle cx={0.08} cy={-0.085} r={0.062} className="fill-card" />
          </g>
        </g>
      </g>
    </svg>
  );
}
