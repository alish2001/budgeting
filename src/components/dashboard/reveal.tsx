"use client";

import { motion, useReducedMotion } from "framer-motion";

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * Opens and closes height so neighbours are pushed along smoothly. This is a
 * layout animation on purpose: transforms would leave the panel edge jumping.
 */
export function Reveal({
  children,
  className,
  slides = false,
}: {
  children: React.ReactNode;
  className?: string;
  /** Glides to a new place among its neighbours instead of jumping there. */
  slides?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      layout={slides && !reduceMotion ? "position" : false}
      initial={{ height: 0, opacity: 0, overflow: "hidden" }}
      animate={{ height: "auto", opacity: 1, transitionEnd: { overflow: "visible" } }}
      exit={{ height: 0, opacity: 0, overflow: "hidden" }}
      transition={{ duration: reduceMotion ? 0 : 0.22, ease: EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
