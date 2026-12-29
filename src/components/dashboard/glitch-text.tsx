"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";

/** How long each torn frame is held. About two screen refreshes. */
const FRAME = 34;
/** How hard each frame of a change tears. The words swap at SWAP. */
const CHANGE = [0.5, 1, 1, 0.8, 0.5, 0.25];
const SWAP = 2;
/** A flicker on the same words. */
const FLICKER = [0.5, 0.8, 0.3];

const STRIPS = 3;
const STREAKS = 9;

const between = (from: number, to: number) => from + Math.random() * (to - from);

/** One torn frame: strips of `other` slip sideways through the line, and data falls out of it. */
function tear(root: HTMLElement, other: string, force: number) {
  const [line, strips, streaks] = Array.from(root.children) as HTMLElement[];
  const share = 84 / STRIPS;
  const edges = [-20];
  Array.from(strips.children).forEach((child, index) => {
    const strip = child as HTMLElement;
    const height = between(0.25, 0.8) * share;
    const top = 8 + index * share + between(0, share - height);
    const shift = (Math.random() < 0.5 ? -1 : 1) * between(0.04, 0.34) * force;
    strip.textContent = other;
    strip.style.clipPath = `inset(${top}% -9em ${100 - top - height}% -2em)`;
    strip.style.transform = `translateX(${shift.toFixed(3)}em)`;
    edges.push(top, top + height);
  });
  edges.push(120);
  // The line itself shows everywhere the strips don't
  const bands: string[] = [];
  for (let index = 0; index < edges.length; index += 2) {
    const [from, to] = [edges[index], edges[index + 1]];
    bands.push(`-1em ${from}%, calc(100% + 1em) ${from}%, calc(100% + 1em) ${to}%, -1em ${to}%`);
  }
  line.style.clipPath = `polygon(${bands.join(", ")})`;
  for (const child of Array.from(streaks.children)) {
    const streak = child as HTMLElement;
    streak.style.left = `${between(0, 100)}%`;
    streak.style.transform = `scaleY(${(Math.random() ** 2 * force).toFixed(2)})`;
  }
  root.dataset.torn = "";
}

function heal(root: HTMLElement) {
  delete root.dataset.torn;
  (root.children[0] as HTMLElement).style.clipPath = "";
}

/**
 * Words that change in a fifth of a second: the signal tears, its colours split, and
 * the next words are already showing through. After Cyberpunk's Blackwall.
 */
export function GlitchText({
  text,
  flickerEvery,
  className,
  style,
}: {
  text: string;
  /** Milliseconds between flickers while the words stay the same. Unset for none. */
  flickerEvery?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  // Drawn once. From then on the words are written along with the frame they change in.
  const [first] = useState(text);
  const shownRef = useRef(text);

  useEffect(() => {
    const root = ref.current;
    const line = root?.children[0];
    if (!root || !line) return;
    const before = shownRef.current;
    shownRef.current = text;
    let timer = 0;

    const flickerLater = () => {
      if (flickerEvery) timer = window.setTimeout(() => play(FLICKER, 0), flickerEvery);
    };
    const play = (forces: number[], swapAt: number) => {
      let frame = 0;
      const step = () => {
        if (frame === forces.length) {
          heal(root);
          flickerLater();
          return;
        }
        const hasSwapped = frame >= swapAt;
        line.textContent = hasSwapped ? text : before;
        // Each side of the change shows through the other
        const isMixed = swapAt > 0 && frame <= swapAt;
        tear(root, isMixed && hasSwapped ? before : text, forces[frame]);
        frame += 1;
        timer = window.setTimeout(step, FRAME);
      };
      step();
    };

    if (reduceMotion) {
      line.textContent = text;
      heal(root);
    } else if (before !== text) play(CHANGE, SWAP);
    else flickerLater();

    return () => {
      window.clearTimeout(timer);
      line.textContent = text;
      heal(root);
    };
  }, [text, flickerEvery, reduceMotion]);

  return (
    <span ref={ref} aria-hidden="true" className={cn("glitch", className)} style={style}>
      <span>{first}</span>
      <span>
        {Array.from({ length: STRIPS }, (_, index) => (
          <span key={index} />
        ))}
      </span>
      <span>
        {Array.from({ length: STREAKS }, (_, index) => (
          <span key={index} />
        ))}
      </span>
    </span>
  );
}
