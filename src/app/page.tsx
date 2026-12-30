"use client";

import { useSyncExternalStore } from "react";
import { MotionConfig } from "framer-motion";
import { BootShell } from "@/components/boot-shell";
import { Dashboard } from "@/components/dashboard/dashboard";
import { SharedLabView } from "@/components/dashboard/shared-lab-view";
import { SharedPlanView } from "@/components/dashboard/shared-plan-view";
import { BackendSync } from "@/lib/backend-sync";
import { BudgetProvider } from "@/lib/budget-context";
import { HAS_BACKEND } from "@/lib/has-backend";
import { useSharedCode, useSharedLabCode } from "@/lib/url-state";

const emptySubscribe = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(emptySubscribe, () => true, () => false);
}

export default function Home() {
  const isHydrated = useIsHydrated();
  const sharedCode = useSharedCode();
  const labCode = useSharedLabCode();

  if (!isHydrated) return <BootShell />;

  return (
    <MotionConfig reducedMotion="user">
      <BudgetProvider>
        {labCode !== null ? (
          <SharedLabView key={labCode} code={labCode} />
        ) : sharedCode !== null ? (
          <SharedPlanView code={sharedCode} />
        ) : (
          <>
            <Dashboard />
            {HAS_BACKEND && <BackendSync />}
          </>
        )}
      </BudgetProvider>
    </MotionConfig>
  );
}
