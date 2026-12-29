import { describe, expect, test } from "bun:test";
import type { BudgetPlan, Scenario } from "@/types/budget";
import { createDefaultPlan } from "@/lib/budget-plan";
import { redactBudgetFromUrl } from "@/lib/budget-serialization";
import { saveUpFor, simulate } from "@/lib/lab";
import {
  adoptScenario,
  decodeLabShare,
  describeSimulation,
  encodeLabShare,
  getLabBasis,
  getLabShareUrl,
  getProjection,
} from "@/lib/lab-share";
import { fromShareCode, toShareCode } from "@/lib/share-code";

const MONTH = "2026-12";

const car: Scenario = {
  id: "car",
  kind: "purchase",
  label: "New car",
  price: 35_000,
  startMonth: "2027-01",
  loan: { downPayment: 5_000, annualRate: 6.5, months: 60 },
  yearlyValueChange: -15,
};
const sofa: Scenario = { id: "sofa", kind: "purchase", label: "Sofa", price: 8_000, startMonth: "2027-01" };

function planWith(scenarios: Scenario[]): BudgetPlan {
  const plan = createDefaultPlan();
  const [needs] = plan.categories;
  return {
    ...plan,
    name: "Secret plan",
    incomeItems: [{ id: "i", label: "Acme Corp", amount: 5_000, sortOrder: 0 }],
    budgetItems: [
      { id: "r", label: "Rent on Elm St", amount: 2_000, categoryId: needs.id, sortOrder: 0 },
      {
        id: "d",
        label: "Visa",
        amount: 500,
        categoryId: needs.id,
        sortOrder: 1,
        debt: { balance: 9_876, annualRate: 20 },
      },
    ],
    settings: {
      ...plan.settings,
      currentNetWorth: 1_234,
      annualReturn: 6,
      annualInflation: 2,
      assets: [
        { id: "a", label: "Tangerine", kind: "cash", value: 3_000 },
        { id: "b", label: "EQ Bank", kind: "cash", value: 4_000 },
        { id: "c", label: "RRSP at Sun Life", kind: "retirement", value: 20_000 },
      ],
    },
    scenarios,
  };
}

const share = (plan: BudgetPlan, includesWorth: boolean) =>
  decodeLabShare(encodeLabShare(plan, MONTH, { includesWorth }))!;

describe("sharing a simulation", () => {
  test("with net worth, it works out exactly the same for them", () => {
    const plan = planWith([car, sofa]);
    const { basis, scenarios } = share(plan, true);
    for (const months of [12, 120, 360]) {
      const mine = simulate({ ...getProjection(getLabBasis(plan, MONTH), months), scenarios: plan.scenarios! });
      const theirs = simulate({ ...getProjection(basis, months), scenarios });
      theirs.values.forEach((value, month) => expect(value).toBeCloseTo(mine.values[month], 4));
      theirs.baseline.forEach((value, month) => expect(value).toBeCloseTo(mine.baseline[month], 4));
      expect(theirs.shortfall?.month).toBe(mine.shortfall?.month);
      expect(theirs.opportunityCost).toBeCloseTo(mine.opportunityCost, 4);
    }
  });

  test("without it, the costs and the month still match", () => {
    const plan = planWith([car]);
    const { basis, scenarios } = share(plan, false);
    expect(basis).toEqual({ month: MONTH, income: 5_000, spending: 2_500, saved: 0, left: 2_500, worth: null });
    const mine = simulate({ ...getProjection(getLabBasis(plan, MONTH), 120), scenarios: [car] });
    const theirs = simulate({ ...getProjection(basis, 120), scenarios });
    expect(theirs.monthlyChange).toBe(mine.monthlyChange);
    expect(theirs.interest).toBe(mine.interest);
  });

  test("nothing in the link is named, and net worth is only there when asked for", () => {
    const plan = planWith([car, { ...sofa, isOff: true }]);
    const read = (includesWorth: boolean) =>
      JSON.stringify(fromShareCode(encodeLabShare(plan, MONTH, { includesWorth })));
    for (const text of [read(true), read(false)]) {
      expect(text).toContain("New car");
      expect(text).not.toMatch(/Secret|Acme|Elm|Visa|Tangerine|EQ Bank|Sun Life|Sofa/);
    }
    expect(read(false)).not.toMatch(/1234|9876|20000|7000|annualInflation/);
    // Accounts that grow alike are one figure
    expect(read(true)).toContain("7000");
    expect(read(true)).not.toMatch(/"value":[34]000/);
  });

  test("the link keeps it out of what a server or analytics sees", () => {
    const url = getLabShareUrl(planWith([car]), MONTH, { includesWorth: false });
    expect(new URL(url).search).toBe("");
    expect(redactBudgetFromUrl(url)).toBe("https://oversight.finance/");
  });

  test("a broken or made-up code is turned down, or cleaned up", () => {
    const code = encodeLabShare(planWith([car]), MONTH, { includesWorth: false });
    expect(decodeLabShare(code.slice(0, 40))).toBeNull();
    expect(decodeLabShare("")).toBeNull();
    expect(decodeLabShare(toShareCode({ v: 1, month: MONTH, scenarios: [] }))).toBeNull();
    expect(decodeLabShare(toShareCode({ v: 2, month: MONTH, scenarios: [car] }))).toBeNull();
    const odd = decodeLabShare(
      toShareCode({ v: 1, month: MONTH, income: "lots", left: null, scenarios: [sofa, 4], worth: { holdings: 3, annualReturn: 900 } }),
    )!;
    expect(odd.scenarios).toHaveLength(1);
    expect(odd.basis).toMatchObject({ income: 0, left: 0 });
    expect(odd.basis.worth?.projection).toMatchObject({ start: 0, holdings: [], annualReturn: 30 });
  });

  test("trying one on your own plan saves up with your money, not theirs", () => {
    const saving = saveUpFor(sofa as never, 1_000, MONTH, 50);
    expect(saving.startMonth).toBe("2028-04");
    const own = adoptScenario(saving, 4_000, MONTH);
    expect(own).toMatchObject({ startMonth: "2027-04", savingUp: { share: 50 } });
    expect(own.id).not.toBe(saving.id);
    expect(adoptScenario(saving, 0, MONTH)).not.toHaveProperty("savingUp");
  });

  test("the message says it in the sender's words", () => {
    expect(describeSimulation(planWith([sofa]), MONTH, { includesWorth: false })).toBe(
      "What if… Sofa?\nTotal cost: $8,000\nAbout 3 months of what I have left over",
    );
    expect(describeSimulation(planWith([car]), MONTH, { includesWorth: false })).toMatch(
      /^What if… New car\?\nTotal cost: \$40,\d{3}\n\$5,\d{3} more than buying outright\nLeft over each month: \$2,500 → \$1,913$/,
    );
  });
});
