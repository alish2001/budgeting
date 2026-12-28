"use client";

import { useSyncExternalStore } from "react";
import { MotionConfig } from "framer-motion";
import { Dashboard } from "@/components/dashboard/dashboard";
import { SharedPlanView } from "@/components/dashboard/shared-plan-view";
import { BudgetProvider } from "@/lib/budget-context";
import { useSharedCode } from "@/lib/url-state";

const emptySubscribe = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(emptySubscribe, () => true, () => false);
}

export default function Home() {
  const isHydrated = useIsHydrated();
  const sharedCode = useSharedCode();

  if (!isHydrated) return null;

  return (
    <MotionConfig reducedMotion="user">
      <BudgetProvider>
        {sharedCode !== null ? <SharedPlanView code={sharedCode} /> : <Dashboard />}
      </BudgetProvider>
    </MotionConfig>
  );
}
