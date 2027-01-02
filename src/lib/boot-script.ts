import { CURRENT_PLAN_STORAGE_KEY } from "@/lib/budget-storage";
import { HAS_BACKEND } from "@/lib/has-backend";
import { SAMPLE_PLAN } from "@/lib/sample-plan";

/**
 * Runs before anything is painted, so that `BootShell` can outline the screen
 * that is about to appear. It ships as text inside the page, so it can't call
 * the app's own code. A wrong guess only affects the outline.
 */
export const BOOT_SCRIPT = `(() => {
  const root = document.documentElement;
  let boot = "empty";
  let view = "plan";
  try {
    const query = new URLSearchParams(location.search);
    const asked = query.get("view");
    if (["overview", "flow", "future", "lab", "settings"${HAS_BACKEND ? ', "rewind"' : ""}].includes(asked)) view = asked;
    else if (asked === "transactions") view = "overview";
    else if (asked === "explore") view = "flow";
    root.dataset.period = query.get("per") === "year" ? "year" : "month";
    let hasPlan = false;
    let hasScenarios = false;
    const stored = localStorage.getItem("${CURRENT_PLAN_STORAGE_KEY}");
    if (stored) {
      root.dataset.returning = "";
      const plan = JSON.parse(stored).currentPlan;
      hasPlan = plan.incomeItems.length + plan.budgetItems.length > 0;
      hasScenarios = plan.scenarios?.length > 0;
      if (hasPlan && plan.name === ${JSON.stringify(SAMPLE_PLAN.name)}) root.dataset.sample = "";
    }
    if (new URLSearchParams(location.hash.slice(1)).has("lab")) boot = "shared-lab";
    else if (query.has("budget") || new URLSearchParams(location.hash.slice(1)).has("budget")) boot = "shared";
    else if (view === "future") boot = hasPlan ? "future" : "bare";
    else if (view === "rewind") boot = "rewind";
    // Flow shows the plan or real spending, and this can't tell which.
    else if (["overview", "flow", "settings"].includes(view)) boot = "bare";
    // With something to try, the lab opens on a figure, just as the future does.
    else if (view === "lab") boot = !hasPlan ? "bare" : hasScenarios ? "future" : "lab";
    else if (hasPlan) boot = "plan";
  } catch {}
  root.dataset.boot = boot;
  root.dataset.view = view;
})();`;
