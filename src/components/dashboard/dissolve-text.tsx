"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";

const DURATION = 620;
/** Side of a block, in ems. */
const BLOCK = 0.1;
/** How far above and below the line blocks are laid, in ems. */
const ABOVE = 0.1;
const BELOW = 0.35;
/** Part of the change a block spends dithered, between the old words and the new. */
const DITHERED = 0.2;

interface Grid {
  size: number;
  columns: number;
  rows: number;
  top: number;
  /** When each block turns, from 0 to 1. */
  turnsAt: number[];
}

/** Turns from left to right, in ragged runs of blocks rather than one clean edge. */
function layGrid(width: number, em: number): Grid {
  const size = Math.max(3, Math.round(em * BLOCK));
  const columns = Math.ceil(width / size) + 1;
  const rows = Math.ceil((em * (1 + ABOVE + BELOW)) / size);
  const turnsAt: number[] = [];
  for (let row = 0; row < rows; row++) {
    let run = 0;
    let offset = 0;
    for (let column = 0; column < columns; column++) {
      if (run === 0) {
        run = 1 + Math.floor(Math.random() * 5);
        offset = Math.random();
      }
      run -= 1;
      turnsAt.push((0.55 * column) / columns + (0.45 - DITHERED) * offset);
    }
  }
  return { size, columns, rows, top: -Math.round(em * ABOVE), turnsAt };
}

/** A clip path of the blocks that pass, with neighbours in a row joined up. */
function clipTo({ size, columns, rows, top, turnsAt }: Grid, passes: (turnsAt: number) => boolean): string {
  let path = "";
  for (let row = 0; row < rows; row++) {
    let from = -1;
    for (let column = 0; column <= columns; column++) {
      const isIn = column < columns && passes(turnsAt[row * columns + column]);
      if (isIn && from < 0) from = column;
      if (!isIn && from >= 0) {
        path += `M${from * size} ${top + row * size}h${(column - from) * size}v${size}h${(from - column) * size}z`;
        from = -1;
      }
    }
  }
  return `path("${path || "M0 0z"}")`;
}

/**
 * Words that dissolve into the next ones block by block, dithered on the way, like
 * data coming through Cyberpunk's Blackwall. Still once they've arrived.
 */
export function DissolveText({ text, color, className }: { text: string; color: string; className?: string }) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  // Drawn once. From then on the words are written along with the change
  const [first] = useState(text);
  const shownRef = useRef({ text, color });

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const [next, last, dither, sparks] = Array.from(root.children) as HTMLElement[];
    const before = shownRef.current;
    shownRef.current = { ...before, text };
    next.textContent = text;
    if (before.text === text || reduceMotion) return;

    last.textContent = before.text;
    last.style.color = before.color;
    dither.textContent = text;
    const em = parseFloat(getComputedStyle(root).fontSize);
    const grid = layGrid(Math.max(next.offsetWidth, last.offsetWidth), em);
    const startedAt = performance.now();
    let frame = 0;

    const settle = () => {
      delete root.dataset.changing;
      next.style.clipPath = "";
    };
    const draw = () => {
      const progress = (performance.now() - startedAt) / DURATION;
      if (progress >= 1) return settle();
      last.style.clipPath = clipTo(grid, (turnsAt) => progress < turnsAt);
      dither.style.clipPath = clipTo(grid, (turnsAt) => progress >= turnsAt && progress < turnsAt + DITHERED);
      next.style.clipPath = clipTo(grid, (turnsAt) => progress >= turnsAt + DITHERED);
      // A few loose blocks along the edge. Picked by their own turn, so they don't flicker
      sparks.style.clipPath = clipTo(
        grid,
        (turnsAt) => (turnsAt * 9973) % 1 < 0.05 && progress >= turnsAt && progress < turnsAt + DITHERED * 0.7,
      );
      root.dataset.changing = "";
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      settle();
    };
  }, [text, reduceMotion]);

  // After the words, which still need the colour they're leaving
  useEffect(() => {
    shownRef.current = { ...shownRef.current, color };
  }, [color]);

  return (
    <span ref={ref} aria-hidden="true" className={cn("dissolve", className)} style={{ color }}>
      <span>{first}</span>
      <span />
      <span />
      <span />
    </span>
  );
}
