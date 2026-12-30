"use client";

import { useEffect, useRef } from "react";
import { readStage, useStage } from "@/lib/assistant/stage";

const HEADER = 64;

/** An outline around what the assistant is changing, scrolled to where it can be seen. */
export function Spotlight() {
  const target = useStage("target");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!target) return;
    let frame = 0;
    let hasScrolled = false;
    const started = performance.now();
    const follow = () => {
      const outline = ref.current;
      const element = document.querySelector(target);
      if (!outline) return;
      if (element) {
        const box = element.getBoundingClientRect();
        if (!hasScrolled) {
          hasScrolled = true;
          const bottom = window.innerHeight - readStage().covered - 24;
          if (box.top < HEADER || Math.min(box.bottom, box.top + 120) > bottom) {
            const middle = (HEADER + bottom) / 2;
            const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            window.scrollTo({ top: window.scrollY + box.top + Math.min(box.height, 60) / 2 - middle, behavior: isStill ? "instant" : "smooth" });
          }
        }
        const height = Math.min(box.height, 200);
        outline.style.transform = `translate(${box.left - 3}px, ${box.top - 3}px)`;
        outline.style.width = `${box.width + 6}px`;
        outline.style.height = `${height + 6}px`;
        outline.style.opacity = "1";
      } else if (performance.now() - started > 1_500) return;
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    const outline = ref.current;
    return () => {
      cancelAnimationFrame(frame);
      if (outline) outline.style.opacity = "0";
    };
  }, [target]);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none fixed left-0 top-0 z-[39] rounded-lg opacity-0 shadow-[0_0_0_2px_var(--assistant),0_0_24px_-2px_var(--assistant)] transition-opacity duration-300"
    />
  );
}
