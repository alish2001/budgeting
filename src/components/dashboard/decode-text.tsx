"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";

const GLYPHS = "aceksvxyz0123456789#<>=+*?";
/** For the thin letters, which anything else would spill out of. */
const THIN_GLYPHS = "/\\[]{}|!:;1";
const THIN = /[\sfijlrtI1.!]/;

/** How often a letter that hasn't locked in changes. */
const TICK = 48;
/** From one letter starting to the next. */
const STAGGER = 42;

function randomFrom(characters: string): string {
  return characters[Math.floor(Math.random() * characters.length)];
}

interface Turn {
  slot: number;
  to: string;
  startsAt: number;
  locksAt: number;
}

/** Letters scramble in place and lock in one after another, like a signal being decoded. */
export function DecodeText({
  text,
  isRestless,
  className,
  style,
}: {
  text: string;
  /** Never quite settles on what it says. */
  isRestless?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  // Drawn once. From then on the letters are written directly, many times a second.
  const [first] = useState(text);
  const shownRef = useRef(text);

  useEffect(() => {
    const line = ref.current;
    if (!line) return;
    const isNew = shownRef.current !== text;
    shownRef.current = text;

    // Each slot is as wide as the letter it's becoming, so nothing jitters
    const slotAt = (index: number) => {
      while (line.children.length <= index) {
        const slot = document.createElement("span");
        slot.className = "decode-slot";
        line.append(slot);
      }
      return line.children[index] as HTMLElement;
    };
    const lock = (index: number, letter: string) => {
      const slot = slotAt(index);
      slot.textContent = letter;
      delete slot.dataset.glyph;
    };

    const letters = Array.from(text);
    const settle = () => {
      letters.forEach((letter, index) => lock(index, letter));
      while (line.children.length > letters.length) line.lastElementChild?.remove();
    };
    if (reduceMotion) return settle();

    const now = performance.now();
    let turns: Turn[] = isNew
      ? Array.from({ length: Math.max(letters.length, line.children.length) }, (_, slot) => {
          const startsAt = now + slot * STAGGER;
          const isGone = slot >= letters.length;
          return {
            slot,
            to: letters[slot] ?? "",
            startsAt,
            locksAt: startsAt + (isGone ? 160 : 380 + Math.random() * 180),
          };
        })
      : [];
    let restlessAt = isRestless ? now + 1_300 : Infinity;
    let timer = 0;

    const tick = () => {
      const time = performance.now();
      if (time >= restlessAt) {
        const slot = Math.floor(Math.random() * letters.length);
        turns.push({ slot, to: letters[slot], startsAt: time, locksAt: time + 320 });
        restlessAt = time + 240;
      }
      turns = turns.filter(({ slot: index, to, startsAt, locksAt }) => {
        if (time < startsAt) return true;
        if (time >= locksAt) {
          lock(index, to);
          return false;
        }
        const slot = slotAt(index);
        if (to) slot.textContent = to;
        const isThin = THIN.test(to || (slot.textContent ?? ""));
        // Now and then a patch of static instead, drawn in CSS
        if (to !== " ") slot.dataset.glyph = Math.random() < 0.16 ? "" : randomFrom(isThin ? THIN_GLYPHS : GLYPHS);
        return true;
      });
      // The end of a longer idea goes once it has faded out
      while (line.children.length > letters.length && !line.lastElementChild?.textContent) {
        line.lastElementChild?.remove();
      }
      if (turns.length > 0 || isRestless) timer = window.setTimeout(tick, TICK);
      else settle();
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [text, isRestless, reduceMotion]);

  return (
    <span ref={ref} aria-hidden="true" className={cn("block whitespace-pre", className)} style={style}>
      {Array.from(first, (letter, index) => (
        <span key={index} className="decode-slot">
          {letter}
        </span>
      ))}
    </span>
  );
}
