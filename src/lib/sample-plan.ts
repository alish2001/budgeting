import type { BudgetPlan, SerializedBudgetV4 } from "@/types/budget";
import { planFromSerialized, serializePlan } from "@/lib/budget-plan";

/** Made-up numbers for trying the app: a subcategory, a side income, money left over. */
export const SAMPLE_PLAN: SerializedBudgetV4 = {
  version: 4,
  name: "Sample plan",
  income: [
    { label: "Salary", amount: 5400 },
    { label: "Side projects", amount: 450 },
  ],
  categories: [
    {
      name: "Needs",
      targetPercentage: 50,
      items: [
        { label: "Groceries", amount: 520 },
        { label: "Transit", amount: 156 },
        { label: "Phone", amount: 45 },
      ],
      children: [
        {
          name: "Housing",
          targetPercentage: 0,
          items: [
            { label: "Rent", amount: 1850 },
            { label: "Utilities", amount: 130 },
            { label: "Internet", amount: 65 },
          ],
        },
      ],
    },
    {
      name: "Wants",
      targetPercentage: 30,
      items: [
        { label: "Dining out", amount: 340 },
        { label: "Travel", amount: 250 },
        { label: "Hobbies", amount: 120 },
        { label: "Subscriptions", amount: 48 },
      ],
    },
    {
      name: "Savings",
      targetPercentage: 20,
      kind: "save",
      items: [
        { label: "Investments", amount: 700 },
        { label: "Emergency fund", amount: 400 },
      ],
    },
  ],
};

/** Still the sample, even after playing with its numbers. */
export function isSamplePlan(plan: BudgetPlan): boolean {
  return plan.name === SAMPLE_PLAN.name;
}

/** The sample exactly as it opened, so nothing in it is worth keeping. */
export function isUntouchedSample(plan: BudgetPlan): boolean {
  return (
    !plan.scenarios?.length &&
    JSON.stringify(serializePlan(plan)) ===
    JSON.stringify(serializePlan(planFromSerialized(SAMPLE_PLAN)))
  );
}
