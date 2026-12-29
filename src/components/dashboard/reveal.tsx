"use client";

import { motion, useReducedMotion } from "framer-motion";

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * Opens and closes height so neighbours are pushed along smoothly. This is a
 * layout animation on purpose: transforms would leave the panel edge jumping.
 */
export function Reveal({ children, className }: { children: React.ReactNode; className?: string }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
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
