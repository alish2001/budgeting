"use client";

import { useEffect, useRef } from "react";
import { AssistantEye } from "@/components/assistant/assistant-eye";
import { useLook } from "@/components/assistant/use-look";
import { readStage, useStage } from "@/lib/assistant/stage";
import { cn } from "@/lib/utils";

const SIZE = 46;
const TRIP_MS = 300;

/** Where it waits: the round button, or the top of the chat. */
const findHome = () => document.querySelector("[data-assistant-home]")?.getBoundingClientRect() ?? null;
const easeInOut = (share: number) => (share < 0.5 ? 4 * share ** 3 : 1 - (2 - 2 * share) ** 3 / 2);

/**
 * The O itself on its way to what's about to change, while the chat stays where it is.
 * It's the same O: the one at home hides while this one is out.
 */
export function Flyer({ layer }: { layer: string }) {
  const flight = useStage("flight");
  const look = useLook();
  const ref = useRef<HTMLDivElement>(null);
  const at = useRef<{ x: number; y: number; scale: number } | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const place = ({ x, y, scale }: { x: number; y: number; scale: number }) => {
      at.current = { x, y, scale };
      element.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    };
    const home = () => {
      const box = findHome();
      return box && { x: box.left + box.width / 2 - SIZE / 2, y: box.top + box.height / 2 - SIZE / 2, scale: box.width / SIZE };
    };
    const showAtHome = (isThere: boolean) => document.documentElement.toggleAttribute("data-assistant-out", !isThere);

    if (!flight && !at.current) return;
    const from = at.current ?? home();
    if (!from) {
      flight?.onThere();
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      at.current = null;
      flight?.onThere();
      return;
    }

    let frame = 0;
    let isThere = false;
    const started = performance.now();
    // Beside it rather than on top, and always where it can be seen
    const goal = () => {
      if (!flight) return home();
      const box = document.querySelector(flight.target)?.getBoundingClientRect();
      if (!box) return null;
      const bottom = window.innerHeight - readStage().covered - SIZE - 12;
      return {
        x: Math.max(6, Math.min(box.right - SIZE * 0.55, window.innerWidth - SIZE - 8)),
        y: Math.max(8, Math.min(box.top - SIZE * 0.45, bottom)),
        scale: 1,
      };
    };
    showAtHome(false);
    element.style.opacity = "1";
    place(from);
    const step = (now: number) => {
      const to = goal();
      const share = Math.min(1, (now - started) / TRIP_MS);
      if (to) {
        const eased = easeInOut(share);
        // A little arc, higher the further it goes
        const lift = Math.min(70, Math.hypot(to.x - from.x, to.y - from.y) * 0.16) * Math.sin(Math.PI * eased);
        place({
          x: from.x + (to.x - from.x) * eased,
          y: from.y + (to.y - from.y) * eased - lift,
          scale: from.scale + (to.scale - from.scale) * eased,
        });
      }
      if (share === 1 && !isThere) {
        isThere = true;
        flight?.onThere();
        if (!flight) {
          at.current = null;
          element.style.opacity = "0";
          showAtHome(true);
          return;
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [flight]);

  useEffect(() => () => document.documentElement.removeAttribute("data-assistant-out"), []);

  return (
    <div ref={ref} aria-hidden="true" className={cn("pointer-events-none fixed left-0 top-0 opacity-0 will-change-transform", layer)}>
      <AssistantEye mood="working" look={look} size={SIZE} />
    </div>
  );
}
