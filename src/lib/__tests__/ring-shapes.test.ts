import { describe, expect, test } from "bun:test";
import { planFromSerialized } from "@/lib/budget-plan";
import { ARC_COUNT, getLogoState, getViewShape, type Arc } from "@/lib/ring-shapes";
import { SAMPLE_PLAN } from "@/lib/sample-plan";
import type { BudgetPlan } from "@/types/budget";

const plan = (change: Partial<typeof SAMPLE_PLAN> = {}) => planFromSerialized({ ...SAMPLE_PLAN, ...change });
const shape = (view: "plan" | "flow" | "future" | "lab", of: BudgetPlan) =>
  getViewShape(view, of, getLogoState(of), "delight").filter((arc) => arc.alpha > 0);
const width = (arcs: Arc[]) => Math.max(...arcs.map((arc) => arc.radius + arc.width / 2));

describe("the shapes the logo takes", () => {
  const empty = plan({ income: [], categories: [] });

  test("fill the menu before anything is in the plan", () => {
    for (const view of ["plan", "flow", "future", "lab"] as const) expect(width(shape(view, empty))).toBeGreaterThan(0.75);
    expect(shape("plan", empty)).toHaveLength(4);
    expect(new Set(shape("future", empty).map((arc) => arc.radius)).size).toBe(21);
  });

  test("keep Flow's outer ring whole however many items there are", () => {
    const items = Array.from({ length: 60 }, (_, index) => ({ label: `Item ${index}`, amount: 10 + index }));
    const busy = plan({
      income: [{ label: "Pay", amount: 4000 }],
      categories: [
        { name: "Needs", targetPercentage: 50, items },
        { name: "Wants", targetPercentage: 50, items: items.slice(0, 5) },
      ],
    });
    const arcs = shape("flow", busy);
    expect(arcs.length).toBeLessThanOrEqual(ARC_COUNT);
    const ends = (radius: number) => Math.max(...arcs.filter((arc) => arc.radius === radius).map((arc) => arc.to));
    expect(ends(0.86)).toBeCloseTo(ends(0.55), 5);
  });
});
