"use client";

import { useSyncExternalStore } from "react";
import { MotionConfig } from "framer-motion";
import { BudgetProvider } from "@/lib/budget-context";

const emptySubscribe = () => () => {};

/** Gives a design exploration the real plan to work with, once there's a browser to read it from. */
export function LookPage({ children }: { children: React.ReactNode }) {
  const isHydrated = useSyncExternalStore(emptySubscribe, () => true, () => false);
  if (!isHydrated) return <div className="min-h-dvh bg-background" />;
  return (
    <MotionConfig reducedMotion="user">
      <BudgetProvider>{children}</BudgetProvider>
    </MotionConfig>
  );
}
