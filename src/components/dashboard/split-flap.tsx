"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";

// Letters it could have been, with the odd piece of noise
const GLYPHS = "ABCDEFGHJKLNOPRSTUVXYZ0123456789#/\\<>[]=+░▒▓";

function randomGlyph(): string {
  return GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
}

function toCells(text: string, columns: number): string[] {
  return Array.from(text.toUpperCase().padEnd(columns).slice(0, columns));
}

/** One character on its own flap. Runs outside React: it turns many times a second. */
class Flap {
  private shown: string;
  private run = 0;
  private timer = 0;
  private folds: Animation[] = [];

  constructor(
    private cell: HTMLElement,
    shown: string,
  ) {
    this.shown = shown;
  }

  private half(name: string): HTMLElement {
    return this.cell.querySelector(`[data-half="${name}"]`) as HTMLElement;
  }

  private write(name: string, glyph: string, isNoise: boolean) {
    const half = this.half(name);
    (half.firstElementChild as HTMLElement).textContent = glyph;
    half.dataset.noise = String(isNoise);
  }

  stop() {
    this.run += 1;
    window.clearTimeout(this.timer);
    this.folds.forEach((fold) => fold.cancel());
    this.folds = [];
  }

  set(glyph: string) {
    this.stop();
    this.shown = glyph;
    for (const name of ["top", "bottom", "falling", "landing"]) this.write(name, glyph, false);
  }

  /** The top half falls, and lands as the bottom half of the next one. */
  private turn(next: string, isNoise: boolean, duration: number, onDone: () => void) {
    const run = this.run;
    const last = this.shown;
    this.shown = next;
    const wasNoise = this.half("top").dataset.noise === "true";
    this.write("falling", last, wasNoise);
    this.write("bottom", last, wasNoise);
    this.write("top", next, isNoise);
    this.write("landing", next, isNoise);
    const fall = this.half("falling").animate(
      [
        { transform: "rotateX(0deg)", visibility: "visible" },
        { transform: "rotateX(-90deg)", visibility: "visible" },
      ],
      { duration: duration / 2, easing: "ease-in" },
    );
    const land = this.half("landing").animate(
      [
        { transform: "rotateX(90deg)", visibility: "visible" },
        { transform: "rotateX(0deg)", visibility: "visible" },
      ],
      { duration: duration / 2, delay: duration / 2, easing: "ease-out" },
    );
    this.folds = [fall, land];
    land.onfinish = () => {
      if (run !== this.run) return;
      this.write("bottom", next, isNoise);
      onDone();
    };
  }

  /** Turns through a few others first, slowing down as it gets there. */
  flipTo(glyph: string, { delay, turns }: { delay: number; turns: number }) {
    this.stop();
    const run = this.run;
    let left = turns;
    const step = () => {
      if (run !== this.run) return;
      left -= 1;
      if (left <= 0) this.turn(glyph, false, 190, () => {});
      else this.turn(randomGlyph(), true, left === 1 ? 110 : 72, step);
    };
    this.timer = window.setTimeout(step, delay);
  }
}

const HALF =
  "absolute inset-x-0 h-1/2 overflow-hidden bg-[color-mix(in_oklab,var(--foreground)_5%,var(--background))] transition-colors duration-300 data-[noise=true]:text-[color-mix(in_oklab,currentColor_45%,transparent)]";
const TOP = "top-0 origin-bottom rounded-t-[0.09em]";
const BOTTOM = "bottom-0 origin-top rounded-b-[0.09em]";

/** A departure board: every character turns over on its own until the words land. */
export function SplitFlap({
  text,
  columns,
  isRestless,
  className,
  style,
}: {
  text: string;
  columns: number;
  /** Never quite settles on what it says. */
  isRestless?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const reduceMotion = useReducedMotion();
  const boardRef = useRef<HTMLSpanElement>(null);
  const flapsRef = useRef<Flap[]>([]);
  const shownRef = useRef(text);
  // Drawn once. From then on each flap writes its own characters.
  const [first] = useState(() => toCells(text, columns));

  useEffect(() => {
    const cells = Array.from(boardRef.current?.children ?? []) as HTMLElement[];
    const flaps = cells.map((cell, index) => new Flap(cell, first[index]));
    flapsRef.current = flaps;
    return () => flaps.forEach((flap) => flap.stop());
  }, [first]);

  useEffect(() => {
    if (shownRef.current === text) return;
    const before = toCells(shownRef.current, columns);
    const after = toCells(text, columns);
    shownRef.current = text;
    flapsRef.current.forEach((flap, index) => {
      if (reduceMotion) return flap.set(after[index]);
      if (before[index] === " " && after[index] === " ") return;
      flap.flipTo(after[index], {
        delay: index * 38,
        turns: after[index] === " " ? 2 + (index % 2) : 5 + Math.floor(Math.random() * 4),
      });
    });
  }, [text, columns, reduceMotion]);

  useEffect(() => {
    if (!isRestless || reduceMotion) return;
    const letters = toCells(text, columns);
    const inUse = letters.flatMap((letter, index) => (letter === " " ? [] : [index]));
    let timer = 0;
    const shuffle = () => {
      const index = inUse[Math.floor(Math.random() * inUse.length)];
      flapsRef.current[index]?.flipTo(letters[index], { delay: 0, turns: 4 });
      timer = window.setTimeout(shuffle, 260);
    };
    // After it has landed
    timer = window.setTimeout(shuffle, 1_300);
    return () => window.clearTimeout(timer);
  }, [isRestless, text, columns, reduceMotion]);

  return (
    <span
      ref={boardRef}
      aria-hidden="true"
      className={cn("flex gap-[0.05em] font-mono font-medium leading-none tracking-normal", className)}
      style={style}
    >
      {first.map((glyph, index) => (
        <span key={index} className="relative block h-[1.22em] w-[0.7em] shrink-0 [perspective:3em]">
          {(["top", "bottom", "falling", "landing"] as const).map((name) => {
            const isTop = name === "top" || name === "falling";
            return (
              <span
                key={name}
                data-half={name}
                className={cn(HALF, isTop ? TOP : BOTTOM, (name === "falling" || name === "landing") && "invisible z-[1]")}
              >
                <span
                  className={cn(
                    "absolute inset-x-0 flex h-[1.22em] items-center justify-center whitespace-pre",
                    isTop ? "top-0" : "bottom-0",
                  )}
                >
                  {glyph}
                </span>
              </span>
            );
          })}
          {/* The hinge */}
          <span className="absolute inset-x-0 top-1/2 z-[2] h-px -translate-y-1/2 bg-background" />
        </span>
      ))}
    </span>
  );
}
