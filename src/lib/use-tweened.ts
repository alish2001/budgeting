import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";

type Values = Record<string, number>;

/**
 * Ease a set of named numbers toward their targets. Retargeting mid-flight
 * carries on from wherever the values are, so dragging a slider stays fluid.
 * Keys that appear start at their target; keys that disappear are dropped.
 *
 * `target` must be memoized: a new object is treated as a new destination.
 */
export function useTweened(target: Values, epsilon = 0.05, speed = 13): Values {
  const reduceMotion = useReducedMotion();
  const [current, setCurrent] = useState(target);
  const currentRef = useRef(target);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const blend = reduceMotion
        ? 1
        : 1 - Math.exp((-speed * Math.min(now - last, 50)) / 1000);
      last = now;
      let settled = true;
      const next: Values = {};
      for (const key in target) {
        const from = currentRef.current[key] ?? target[key];
        const distance = target[key] - from;
        if (Math.abs(distance) <= epsilon || blend === 1) {
          next[key] = target[key];
        } else {
          next[key] = from + distance * blend;
          settled = false;
        }
      }
      currentRef.current = next;
      setCurrent(next);
      if (!settled) frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, epsilon, speed, reduceMotion]);

  return current;
}
