import type { BudgetPlan, CountedAsset, GrantScenario, PayScenario, Scenario, SharesScenario } from "@/types/budget";
import { getAssets, toHolding } from "@/lib/assets";
import { getLatestGrant, type ScenarioTemplate } from "@/lib/lab";
import { guessRegion, toSalary, type Salary } from "@/lib/pay";

/** What a what-if about pay or stock can be tied to in the plan. */
export interface LabOwn {
  /** Salaries before tax first, then the largest. */
  salaries: Salary[];
  investments: (CountedAsset & { label: string })[];
}

export function getLabOwn(plan: BudgetPlan): LabOwn {
  return {
    salaries: plan.incomeItems
      .filter(({ amount }) => amount > 0)
      .map((item) => toSalary(item))
      .sort(
        (a, b) => Number(a.isEstimated ?? false) - Number(b.isEstimated ?? false) || b.pay.gross - a.pay.gross,
      ),
    // Only what can be spent: selling these swaps one kind of money for another
    investments: getAssets(plan)
      .filter(({ kind }) => kind === "invested")
      .map((asset) => ({
        assetId: asset.id,
        label: asset.label,
        value: asset.value,
        annualRate: toHolding(asset, plan.settings).annualRate,
      })),
  };
}

/** The salary to start from. Without any income, tax starts from nothing. */
export function getMainSalary({ salaries }: LabOwn, template?: ScenarioTemplate): Salary {
  return (
    // More stock comes from wherever there is some already
    (template === "grant" ? salaries.find(({ pay }) => getLatestGrant(pay)) : undefined) ??
    salaries[0] ?? {
      label: "",
      pay: { country: "CA", region: guessRegion(), gross: 0, ownRrspPercent: 0, employerRrspPercent: 0 },
    }
  );
}

/** The part of a salary that a scenario keeps. */
export function pickSalary({ incomeId, pay, isEstimated }: Salary): Pick<PayScenario, "incomeId" | "pay" | "isEstimated"> {
  return { incomeId, pay, isEstimated };
}

/** "Shopify" and "Shopify shares". */
export function isSameCompany(a: string, b: string): boolean {
  const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  return words(a).includes(words(b)) || words(b).includes(words(a));
}

/** The investment that a company's name points at: "Shopify" is "Shopify shares". */
export function findCounted(name: string, { investments }: LabOwn): CountedAsset | undefined {
  const said = name.trim().toLowerCase();
  if (said.length < 3) return undefined;
  const found = investments.find(({ label }) => isSameCompany(label, said));
  return found && { assetId: found.assetId, value: found.value, annualRate: found.annualRate };
}

function refresh<Tied extends PayScenario | SharesScenario | GrantScenario>(scenario: Tied, plan: BudgetPlan): Tied {
  const next = { ...scenario };
  const income = plan.incomeItems.find(({ id }) => id === scenario.incomeId);
  if (income) Object.assign(next, pickSalary(toSalary(income, scenario.pay.region)));
  if (next.kind === "shares" && next.counted) {
    const { assetId } = next.counted;
    const asset = (plan.settings.assets ?? []).find(({ id, kind }) => id === assetId && kind === "invested");
    next.counted = asset && { assetId, value: asset.value, annualRate: toHolding(asset, plan.settings).annualRate };
  }
  // The same object when nothing moved, so an editor can tell
  return JSON.stringify(next) === JSON.stringify(scenario) ? scenario : next;
}

/** The plan's scenarios, going by today's salaries and assets rather than those of the day they were made. */
export function getScenarios(plan: BudgetPlan): Scenario[] {
  return (plan.scenarios ?? []).map((scenario) =>
    scenario.kind === "pay" || scenario.kind === "shares" || scenario.kind === "grant"
      ? refresh(scenario, plan)
      : scenario,
  );
}
