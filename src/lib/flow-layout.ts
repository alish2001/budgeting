import type { BudgetPlan } from "@/types/budget";
import {
  getSortedIncomeItems,
  getSubtreeCategoryIds,
  getSubtreeItemTotal,
  getTopLevelCategories,
  getTotalBudgeted,
  getTotalIncome,
  getUnassignedItems,
} from "@/lib/budget-plan";

export const LEFTOVER_ID = "leftover";
export const UNASSIGNED_ID = "unassigned";
export const SHORTFALL_ID = "shortfall";

export interface FlowLeaf {
  id: string;
  label: string;
  value: number;
  /** Top and height of the drawn bar. */
  y: number;
  height: number;
  /** Vertical room reserved for the label, never less than the minimum. */
  slotY: number;
  slotHeight: number;
}

export interface FlowGroup {
  id: string;
  label: string;
  value: number;
  colorToken: string | null;
  sortOrder: number;
  y: number;
  height: number;
  sourceY: number;
  leaves: FlowLeaf[];
}

export interface FlowSource {
  id: string;
  label: string;
  value: number;
  y: number;
  height: number;
}

export interface FlowLayout {
  height: number;
  total: number;
  sources: FlowSource[];
  groups: FlowGroup[];
}

interface FlowOptions {
  minSlot: number;
  leafGap: number;
  groupGap: number;
  minHeight: number;
  /** Smaller items past this many per category are merged into one row. */
  maxLeaves: number;
}

/** Lay out income → categories → items as a three-column flow. */
export function layoutFlow(plan: BudgetPlan, options: FlowOptions): FlowLayout | null {
  const { minSlot, leafGap, groupGap, maxLeaves } = options;
  const income = getTotalIncome(plan);
  const budgeted = getTotalBudgeted(plan);
  const total = Math.max(income, budgeted);
  if (total <= 0) return null;

  type Seed = Pick<FlowGroup, "id" | "label" | "value" | "colorToken" | "sortOrder"> & {
    items: { id: string; label: string; value: number }[];
  };

  const toItems = (id: string, items: { id: string; label: string; amount: number }[]) => {
    const sorted = items
      .filter((item) => item.amount > 0)
      .map((item) => ({ id: item.id, label: item.label, value: item.amount }))
      .sort((a, b) => b.value - a.value);
    if (sorted.length <= maxLeaves) return sorted;
    const rest = sorted.slice(maxLeaves - 1);
    return [
      ...sorted.slice(0, maxLeaves - 1),
      {
        id: `${id}:rest`,
        label: `${rest.length} more`,
        value: rest.reduce((sum, item) => sum + item.value, 0),
      },
    ];
  };

  const seeds: Seed[] = getTopLevelCategories(plan).map((category) => {
    const subtree = new Set(getSubtreeCategoryIds(plan.categories, category.id));
    return {
      id: category.id,
      label: category.name,
      value: getSubtreeItemTotal(plan, category.id),
      colorToken: category.colorToken,
      sortOrder: category.sortOrder,
      items: toItems(
        category.id,
        plan.budgetItems.filter(
          (item) => item.categoryId !== null && subtree.has(item.categoryId),
        ),
      ),
    };
  });

  const unassigned = getUnassignedItems(plan);
  seeds.push({
    id: UNASSIGNED_ID,
    label: "Unassigned",
    value: unassigned.reduce((sum, item) => sum + item.amount, 0),
    colorToken: null,
    sortOrder: 0,
    items: toItems(UNASSIGNED_ID, unassigned),
  });

  const leftover = income - budgeted;
  if (leftover > 0) {
    seeds.push({
      id: LEFTOVER_ID,
      label: "Left over",
      value: leftover,
      colorToken: null,
      sortOrder: 0,
      items: [{ id: `${LEFTOVER_ID}:all`, label: "Left over", value: leftover }],
    });
  }

  const visible = seeds.filter((seed) => seed.value > 0);
  const leafCount = visible.reduce((sum, seed) => sum + seed.items.length, 0);
  const gaps =
    (visible.length - 1) * groupGap + (leafCount - visible.length) * leafGap;
  const height = Math.max(options.minHeight, leafCount * (minSlot + 4) + gaps);

  // Find the scale at which bars, padded to the minimum label slot, fill the
  // height exactly.
  const room = height - gaps;
  const values = visible.flatMap((seed) => seed.items.map((item) => item.value));
  let low = 0;
  let high = room / total;
  for (let step = 0; step < 40; step += 1) {
    const mid = (low + high) / 2;
    const used = values.reduce((sum, value) => sum + Math.max(minSlot, value * mid), 0);
    if (used > room) high = mid;
    else low = mid;
  }
  const scale = low;

  const barHeight = total * scale;
  const barTop = (height - barHeight) / 2;
  let cursor = 0;
  let sourceCursor = barTop;

  const groups = visible.map((seed): FlowGroup => {
    const top = cursor;
    const leaves = seed.items.map((item, index): FlowLeaf => {
      const slotHeight = Math.max(minSlot, item.value * scale);
      const leafHeight = item.value * scale;
      const leaf = {
        ...item,
        slotY: cursor,
        slotHeight,
        y: cursor + (slotHeight - leafHeight) / 2,
        height: leafHeight,
      };
      cursor += slotHeight + (index < seed.items.length - 1 ? leafGap : 0);
      return leaf;
    });
    const groupHeight = seed.value * scale;
    const group: FlowGroup = {
      id: seed.id,
      label: seed.label,
      value: seed.value,
      colorToken: seed.colorToken,
      sortOrder: seed.sortOrder,
      y: top + (cursor - top - groupHeight) / 2,
      height: groupHeight,
      sourceY: sourceCursor,
      leaves,
    };
    sourceCursor += groupHeight;
    cursor += groupGap;
    return group;
  });

  let incomeCursor = barTop;
  const sources: FlowSource[] = getSortedIncomeItems(plan)
    .filter((item) => item.amount > 0)
    .map((item) => {
      const source = {
        id: item.id,
        label: item.label,
        value: item.amount,
        y: incomeCursor,
        height: item.amount * scale,
      };
      incomeCursor += source.height;
      return source;
    });
  if (leftover < 0) {
    sources.push({
      id: SHORTFALL_ID,
      label: "Not covered",
      value: -leftover,
      y: incomeCursor,
      height: -leftover * scale,
    });
  }

  return { height, total, sources, groups };
}

/** A filled ribbon between two vertical edges. */
export function ribbonPath(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  height: number,
): string {
  const mid = (x0 + x1) / 2;
  return [
    `M${x0},${y0}`,
    `C${mid},${y0} ${mid},${y1} ${x1},${y1}`,
    `L${x1},${y1 + height}`,
    `C${mid},${y1 + height} ${mid},${y0 + height} ${x0},${y0 + height}`,
    "Z",
  ].join("");
}
