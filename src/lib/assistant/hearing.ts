import { useSyncExternalStore } from "react";

let level = 0;
const listeners = new Set<() => void>();

/** How loud it is, 0 to 1. In steps, so the page doesn't redraw for every breath. */
export function setLoudness(next: number): void {
  const step = Math.round(next * 12) / 12;
  if (step === level) return;
  level = step;
  listeners.forEach((listener) => listener());
}

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
};

export const useLoudness = () => useSyncExternalStore(subscribe, () => level, () => 0);
