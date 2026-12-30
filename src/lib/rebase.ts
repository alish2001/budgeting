import { normalizePlan } from "@/lib/budget-normalize";
import type { SpendingLog } from "@/lib/spending";
import type { BudgetPlan, SavedBudget } from "@/types/budget";

export interface Rebased {
  plan: BudgetPlan;
  savedBudgets: SavedBudget[];
  spending: SpendingLog;
}

type Json = Record<string, unknown>;
type WithId = Json & { id: string };

class Conflict extends Error {}

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (value: unknown): value is WithId[] =>
  Array.isArray(value) && value.every((entry) => isObject(entry) && typeof entry.id === "string");

/** A missing key and an undefined one are the same thing, as they are in JSON. */
export function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((entry, index) => isEqual(entry, b[index]));
  if (!isObject(a) || !isObject(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => isEqual(a[key], b[key]));
}

/** Always moving, and never something a person chose. */
const BOOKKEEPING = new Set(["updatedAt", "createdAt", "lastModifiedAt", "selectedCategoryId", "sortOrder"]);

function merge(base: unknown, mine: unknown, theirs: unknown, mineWins: boolean): unknown {
  if (isEqual(mine, base) || isEqual(mine, theirs)) return theirs;
  if (isEqual(theirs, base)) return mine;
  if (isList(mine) && isList(theirs) && (base === undefined || isList(base))) return mergeLists(base ?? [], mine, theirs, mineWins);
  if (isObject(mine) && isObject(theirs) && isObject(base ?? {})) {
    const from = (base ?? {}) as Json;
    return Object.fromEntries(
      [...new Set([...Object.keys(theirs), ...Object.keys(mine)])].map((key) => [
        key,
        merge(from[key], mine[key], theirs[key], mineWins || BOOKKEEPING.has(key)),
      ]).filter(([, value]) => value !== undefined),
    );
  }
  if (mineWins) return mine;
  throw new Conflict();
}

function mergeLists(base: WithId[], mine: WithId[], theirs: WithId[], mineWins: boolean): WithId[] {
  const before = new Map(base.map((entry) => [entry.id, entry]));
  const here = new Map(mine.map((entry) => [entry.id, entry]));
  const there = new Set(theirs.map(({ id }) => id));
  const merged = theirs.flatMap((entry): WithId[] => {
    const own = here.get(entry.id);
    // Removed here, or added there.
    if (!own) return before.has(entry.id) ? [] : [entry];
    return [merge(before.get(entry.id), own, entry, mineWins) as WithId];
  });
  const added = mine.filter((entry) => {
    if (there.has(entry.id)) return false;
    const old = before.get(entry.id);
    // Removed there while it was being changed here.
    if (old && !isEqual(old, entry) && !mineWins) throw new Conflict();
    return !old;
  });
  return [...merged, ...added];
}

/**
 * Puts what changed on this device on top of what the database has now, given what both
 * started from. Null when the same part of the plan was changed in both places, which only
 * a person can settle.
 */
export function rebase(base: Rebased, mine: Rebased, theirs: Rebased): Rebased | null {
  try {
    const plan = normalizePlan(merge(base.plan, mine.plan, theirs.plan, false));
    if (!plan) return null;
    return {
      plan,
      savedBudgets: merge(base.savedBudgets, mine.savedBudgets, theirs.savedBudgets, true) as SavedBudget[],
      spending: merge(base.spending, mine.spending, theirs.spending, true) as SpendingLog,
    };
  } catch (error) {
    if (error instanceof Conflict) return null;
    throw error;
  }
}
