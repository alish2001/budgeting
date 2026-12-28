"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { Dashboard } from "@/components/dashboard/dashboard";
import { SharedPlanView } from "@/components/dashboard/shared-plan-view";
import { BudgetProvider, readStoredPlanHasData, useBudget } from "@/lib/budget-context";
import { hasPlanData } from "@/lib/budget-plan";
import { hasSkippedOnboarding } from "@/lib/onboarding-gate";
import { useSharedCode } from "@/lib/url-state";

const emptySubscribe = () => () => {};

function useIsHydrated() {
  return useSyncExternalStore(emptySubscribe, () => true, () => false);
}

/** First-time visitors get the guided setup, unless they've skipped it before. */
function DashboardOrOnboarding() {
  const router = useRouter();
  const { state } = useBudget();
  // The live plan counts too: a copy just made from a link isn't stored yet.
  const hasLivePlan = hasPlanData(state);
  const [isReady, setIsReady] = useState(false);

  // Decided once, so clearing the plan later doesn't send anyone away. It waits
  // for an effect because leaving onboarding saves the new plan on unmount.
  useEffect(() => {
    if (isReady) return;
    if (hasLivePlan || readStoredPlanHasData() || hasSkippedOnboarding()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsReady(true);
    } else {
      router.replace("/onboarding");
    }
  }, [router, isReady, hasLivePlan]);

  return isReady ? <Dashboard /> : null;
}

export default function Home() {
  const isHydrated = useIsHydrated();
  const sharedCode = useSharedCode();

  if (!isHydrated) return null;

  return (
    <MotionConfig reducedMotion="user">
      <BudgetProvider>
        {sharedCode !== null ? <SharedPlanView code={sharedCode} /> : <DashboardOrOnboarding />}
      </BudgetProvider>
    </MotionConfig>
  );
}
