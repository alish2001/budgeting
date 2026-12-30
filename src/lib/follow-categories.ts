import type { BudgetPlan } from "@/types/budget";
import { createCategory, getTopLevelCategories, nextItemSortOrder } from "@/lib/budget-plan";
import { applyDraft, headingFor, type DraftRow } from "@/lib/plan-draft";
import { CATEGORY_SEPARATOR, categoryKey, matchCategory, plainName, type SpendingLog } from "@/lib/spending";

/** A category at the source, outermost name first. */
export interface FollowedCategory {
  path: string[];
  kind: "spending" | "income" | "transfer";
  isGroup: boolean;
  isArchived: boolean;
}

const lastOf = (path: string[]) => path[path.length - 1] ?? "";
const isSame = (a: string, b: string) => plainName(a) === plainName(b);

/**
 * Carries what changed about a source's categories over to the plan: new names, moves to
 * another group, and new categories, which start at $0. Amounts are never touched, and
 * neither is anything that was renamed here or left out of the plan on purpose.
 */
export function followCategories(
  current: { plan: BudgetPlan; log: SpendingLog },
  before: ReadonlyMap<unknown, FollowedCategory>,
  after: ReadonlyMap<unknown, FollowedCategory>,
): { plan: BudgetPlan; log: SpendingLog } {
  let { plan, log } = current;
  // Without anything to compare with, all of them would look new.
  if (before.size === 0) return current;

  const all = [...after];
  for (const [id, { path }] of all.filter(([, { isGroup }]) => isGroup)) {
    const old = before.get(id)?.path;
    if (!old || lastOf(old) === lastOf(path)) continue;
    const heading = getTopLevelCategories(plan).find(({ name }) => isSame(name, lastOf(old)));
    if (!heading) continue;
    plan = {
      ...plan,
      categories: plan.categories.map((category) =>
        category === heading ? { ...category, name: lastOf(path) } : category,
      ),
    };
  }

  const usesGroups = all.some(
    ([, { path, isGroup }]) => isGroup && getTopLevelCategories(plan).some(({ name }) => isSame(name, lastOf(path))),
  );
  const added: DraftRow[] = [];
  for (const [id, { path, kind, isGroup, isArchived }] of all) {
    if (isGroup) continue;
    const old = before.get(id)?.path;
    if (!old) {
      const isMissing = kind === "spending" && !isArchived && !plan.budgetItems.some(({ label }) => isSame(label, lastOf(path)));
      if (isMissing) added.push({ key: path.join("\n"), path, label: lastOf(path), isIncome: false, amount: 0 });
      continue;
    }
    if (old.join("\n") === path.join("\n")) continue;
    const [oldKey, newKey] = [old, path].map((names) => categoryKey(names.join(CATEGORY_SEPARATOR)));
    const target = log.rules[oldKey] ?? matchCategory(plan, old);
    if (log.rules[oldKey] !== undefined) {
      const rules = { ...log.rules, [newKey]: log.rules[newKey] ?? log.rules[oldKey] };
      if (oldKey !== newKey) delete rules[oldKey];
      log = { ...log, rules };
    }
    const item = plan.budgetItems.find((candidate) => candidate.id === target);
    if (!item || !isSame(item.label, lastOf(old))) continue;
    let categoryId = item.categoryId;
    const wasIn = plan.categories.find((category) => category.id === categoryId)?.name ?? "";
    // Moved to another group there, and still where that group was here.
    if (path.length > 1 && old.length > 1 && isSame(wasIn, old[0]) && !isSame(wasIn, path[0])) {
      let heading = getTopLevelCategories(plan).find(({ name }) => isSame(name, path[0]));
      if (!heading) {
        heading = createCategory(plan, path[0]);
        plan = { ...plan, categories: [...plan.categories, heading] };
      }
      categoryId = heading.id;
    }
    const sortOrder = categoryId === item.categoryId ? item.sortOrder : nextItemSortOrder(plan, categoryId);
    plan = {
      ...plan,
      budgetItems: plan.budgetItems.map((candidate) =>
        candidate === item ? { ...item, label: lastOf(path), categoryId, sortOrder } : candidate,
      ),
    };
  }
  if (added.length === 0) return { plan, log };
  const arrangement = usesGroups ? "groups" : "starters";
  // Largest first is how rows usually come; new ones have no amounts, so by name.
  added.sort((a, b) => headingFor(a, arrangement).localeCompare(headingFor(b, arrangement)) || a.label.localeCompare(b.label));
  return applyDraft(plan, log, added, arrangement);
}
