import { useOwner } from "@/lib/account";
import { useAccountCount } from "@/lib/account-read";
import { useBudget } from "@/lib/budget-context";
import { useSyncStatus } from "@/lib/sync-status";
import { useAskedFlowSide, type FlowSide } from "@/lib/url-state";

/** Whether there are any purchases, on the page or still in the account. */
export function useHasPurchases(): boolean {
  const { spending } = useBudget();
  return useAccountCount() > 0 || spending.transactions.length > 0;
}

/** What Flow shows: what was asked for, or else what was really spent once there is any. Null until that's known. */
export function useFlowSide(): FlowSide | null {
  const asked = useAskedFlowSide();
  const hasPurchases = useHasPurchases();
  const isChecking = useSyncStatus() === "checking";
  const owner = useOwner();
  if (asked) return asked;
  if (hasPurchases) return "actual";
  return owner && isChecking ? null : "planned";
}
