import { describe, expect, test } from "bun:test";
import { readSubject } from "@/lib/api";
import { bringAssets } from "@/lib/backend-sync";
import { createDefaultPlan } from "@/lib/budget-plan";
import { redactBudgetFromUrl } from "@/lib/budget-serialization";
import type { Asset, BudgetPlan } from "@/types/budget";

const own = (assets: Asset[], currentNetWorth?: number): BudgetPlan => {
  const plan = createDefaultPlan();
  return { ...plan, settings: { ...plan.settings, assets, currentNetWorth } };
};
const condo: Asset = { id: "a", label: "Condo", kind: "home", value: 500_000 };

describe("signing in with assets listed in this browser", () => {
  test("adds the ones the account doesn't have", () => {
    const car: Asset = { id: "b", label: "Car", kind: "car", value: 9_000 };
    const sameCondo = { ...condo, id: "c", label: " condo ", value: 1 };
    expect(bringAssets(own([condo], 10), own([sameCondo, car], 99)).settings).toMatchObject({
      assets: [condo, car],
      currentNetWorth: 10,
    });
  });

  test("leaves an account alone when there's nothing to add", () => {
    const account = own([condo], 10);
    expect(bringAssets(account, own([condo]))).toBe(account);
  });
});

test("reads who a token is for, accents and all", () => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  expect(readSubject(`${part({ alg: "EdDSA" })}.${part({ sub: "someone", name: "Zoë ✨" })}.x`)).toBe("someone");
  expect(readSubject("junk")).toBeNull();
});

test("keeps reset tokens out of analytics", () => {
  expect(redactBudgetFromUrl("https://x.example/sign-in?reset=&token=abc")).toBe("https://x.example/sign-in?reset=");
});
