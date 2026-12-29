import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";

/** The numbers that place something. The last one is its opacity. */
export type Shape = number[];

export interface MorphItem {
  id: string;
  /** Closest first. New parts split off the nearest one that was there, and old ones fold into it. */
  ancestors: string[];
  shape: Shape;
}

interface MorphOptions<Item extends MorphItem> {
  /** Draw one item. Runs on every frame, so it writes to the DOM directly. */
  draw: (element: Element, shape: Shape) => void;
  /** Where something starts when it splits off, or ends when it folds in. */
  fold: (item: Item, ancestor: Shape) => Shape;
  /** Where something without an ancestor in view comes from or goes, given how a shared item moved. */
  carry?: (shape: Shape, from: Shape, to: Shape) => Shape;
  /** The item that `carry` follows. */
  pivot?: string;
}

const STIFFNESS = 190;
const DAMPING = 23;

const fade = (shape: Shape): Shape => [...shape.slice(0, -1), 0];

/**
 * Animates between layouts in which things split up and join together. `items`
 * must be memoized. Returns what to render, including what's on its way out.
 */
export function useMorph<Item extends MorphItem>(items: Item[], options: MorphOptions<Item>) {
  const reduceMotion = useReducedMotion();
  const [shown, setShown] = useState<{ items: Item[]; leaving: Item[] }>({ items, leaving: [] });
  if (shown.items !== items) {
    const ids = new Set(items.map(({ id }) => id));
    setShown({ items, leaving: [...shown.items, ...shown.leaving].filter(({ id }) => !ids.has(id)) });
  }

  const elements = useRef(new Map<string, Element>());
  const live = useRef(new Map<string, { shape: Shape; speed: Shape }>());
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });

  const register = useCallback((id: string) => (element: Element | null) => {
    if (element) elements.current.set(id, element);
    else elements.current.delete(id);
  }, []);

  useLayoutEffect(() => {
    if (shown.items !== items) return;
    const { fold, carry, pivot } = optionsRef.current;
    const states = live.current;
    const before = new Map([...states].map(([id, { shape }]) => [id, shape]));
    const targets = new Map(items.map(({ id, shape }) => [id, shape]));
    const movedFrom = pivot === undefined ? undefined : before.get(pivot);
    const movedTo = pivot === undefined ? undefined : targets.get(pivot);

    for (const item of items) {
      if (states.has(item.id)) continue;
      const ancestor = item.ancestors.find((id) => before.has(id));
      let start = fade(item.shape);
      if (ancestor) start = fade(fold(item, before.get(ancestor)!));
      else if (carry && movedFrom && movedTo) start = fade(carry(item.shape, movedTo, movedFrom));
      states.set(item.id, { shape: start, speed: start.map(() => 0) });
    }
    for (const item of shown.leaving) {
      const state = states.get(item.id);
      if (!state) continue;
      const ancestor = item.ancestors.find((id) => targets.has(id));
      let end = state.shape;
      if (ancestor) end = fold(item, targets.get(ancestor)!);
      else if (carry && movedFrom && movedTo) end = carry(state.shape, movedFrom, movedTo);
      targets.set(item.id, fade(end));
    }
    for (const id of states.keys()) if (!targets.has(id)) states.delete(id);

    const drawAll = () => {
      for (const [id, { shape }] of states) {
        const element = elements.current.get(id);
        if (element) optionsRef.current.draw(element, shape);
      }
    };
    const finish = () => {
      for (const [id, target] of targets) states.set(id, { shape: target, speed: target.map(() => 0) });
      drawAll();
      if (shown.leaving.length > 0) {
        for (const { id } of shown.leaving) states.delete(id);
        setShown((current) => (current.items === items ? { items, leaving: [] } : current));
      }
    };

    // First, so nothing is painted before it has a place.
    drawAll();
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      if (reduceMotion) return finish();
      let left = Math.min(now - last, 48) / 1000;
      last = now;
      let isMoving = false;
      while (left > 0) {
        const step = Math.min(left, 0.008);
        left -= step;
        for (const [id, { shape, speed }] of states) {
          const target = targets.get(id)!;
          for (let index = 0; index < shape.length; index += 1) {
            speed[index] += (STIFFNESS * (target[index] - shape[index]) - DAMPING * speed[index]) * step;
            shape[index] += speed[index] * step;
          }
        }
      }
      for (const [id, { shape, speed }] of states) {
        const target = targets.get(id)!;
        if (shape.some((value, index) => Math.abs(target[index] - value) > 0.15 || Math.abs(speed[index]) > 2)) {
          isMoving = true;
          break;
        }
      }
      if (!isMoving) return finish();
      drawAll();
      frame = requestAnimationFrame(tick);
    };
    // Targets are shared with React, so keep the moving copies separate.
    for (const [id, { shape, speed }] of states) states.set(id, { shape: [...shape], speed: [...speed] });
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [items, shown, reduceMotion]);

  return { shown: shown.items, leaving: shown.leaving, register };
}
