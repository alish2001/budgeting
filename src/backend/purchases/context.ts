import { insertRows, type Db } from "@/backend/db";
import { toRecord } from "@/backend/imports/lunch-money";
import { readIds } from "@/backend/plan-store";
import { WAITING, readPlace } from "@/lib/assistant/look";
import { createDefaultPlan, isTransferCategory } from "@/lib/budget-plan";
import { createResolver, EMPTY_SPENDING, merchantKey, NOT_SPENDING, type Place } from "@/lib/spending";
import type { BudgetLineItem, BudgetPlan, CategoryKind, DebtDetails } from "@/types/budget";

type Ids = Awaited<ReturnType<typeof readIds>>;

/** The plan as far as purchases care, by the database's own ids. */
export interface Context {
  spaceId: string;
  plan: BudgetPlan;
  /** Every place a purchase can point at, also ones that left the plan, and what each is called. */
  names: Record<string, string[]>;
  items: Map<string, { category_id: string | null }>;
  categories: Set<string>;
  resolve: (target: string | undefined) => Place | null | typeof NOT_SPENDING;
  ids: Ids;
}

export const isPurchase = "exists (select 1 from assets a where a.id = t.asset_id and a.kind = 'currency') and t.kind not in ('trade', 'opening')";

/** `purchases` are the app's ids of any that will be asked about. */
export async function readContext(db: Db, spaceId: string, purchases: string[] = []): Promise<Context> {
  const categories = await db.query<{ id: string; name: string; kind: CategoryKind | null; parent_id: string | null; sort_order: number; target: number | null }>(
    `select c.id, c.name, c.kind, c.parent_id, c.sort_order, pc.target_percentage::float8 as target
     from categories c left join plan_categories pc on pc.category_id = c.id and pc.plan_id = (select id from plans where is_current)
     order by c.sort_order, c.id`);
  const items = await db.query<{
    id: string; category_id: string | null; direction: "in" | "out"; label: string; amount: number; sort_order: number;
    has_debt: boolean; repayment: DebtDetails["repayment"] | null; from_pay: BudgetLineItem["fromPay"] | null; is_archived: boolean;
  }>(`select id, category_id, direction, label, monthly_amount::float8 as amount, sort_order, account_id is not null as has_debt, repayment, from_pay, is_archived
      from plan_items where plan_id = (select id from plans where is_current) order by sort_order, id`);
  const plan: BudgetPlan = {
    ...createDefaultPlan(),
    categories: categories.filter(({ target }) => target !== null).map(({ id, name, kind, parent_id, sort_order, target }) => ({
      id, name, targetPercentage: target!, colorToken: "", sortOrder: sort_order, parentCategoryId: parent_id, ...(kind && { kind }),
    })),
    budgetItems: items.filter(({ direction, is_archived }) => direction === "out" && !is_archived).map((item) => ({
      id: item.id, label: item.label, amount: item.amount, categoryId: item.category_id, sortOrder: item.sort_order,
      ...(item.from_pay && { fromPay: item.from_pay }),
      // What's owed doesn't matter here, only that something is
      ...(item.has_debt && { debt: { balance: 0, annualRate: 0, ...(item.repayment && { repayment: item.repayment }) } }),
    })),
  };
  const byId = new Map(categories.map((category) => [category.id, category]));
  const pathOf = (id: string | null): string[] => {
    const category = id ? byId.get(id) : undefined;
    return category ? [...pathOf(category.parent_id), category.name] : [];
  };
  const names = Object.fromEntries([
    ...categories.map(({ id }): [string, string[]] => [id, pathOf(id)]),
    ...items.map(({ id, category_id, label }): [string, string[]] => [id, [...pathOf(category_id), label]]),
  ]);
  return {
    spaceId, plan, names, items: new Map(items.map((item) => [item.id, item])), categories: new Set(byId.keys()),
    resolve: createResolver(plan, { ...EMPTY_SPENDING, names }), ids: await readIds(db, spaceId, { external: purchases.flatMap((id) => toRecord(id)?.externalId ?? []) }),
  };
}

export interface PlaceRow {
  target: string;
  /** Null for one that isn't in the plan, nor anything by its name: still to be sorted. */
  state: "place" | "move";
  item: string | null;
  category: string | null;
  name: string;
  top: string;
  kind: string | null;
  need: string | null;
}

/** Joins the steps of a kind, inside SQL. Can't be typed. */
export const STEP = "\u001f";

/** What every target comes down to, worked out once here so that SQL has nothing to decide. */
export function listPlaces({ plan, names, resolve }: Context): PlaceRow[] {
  return Object.keys(names).flatMap((target): PlaceRow[] => {
    const place = resolve(target);
    if (place === null) return [];
    if (place === NOT_SPENDING) return [{ target, state: "move", item: null, category: null, name: "Not spending", top: WAITING, kind: null, need: null }];
    const { name, top, kind, need } = readPlace(plan, place);
    return [{ target, state: "place", item: place.itemId, category: place.categoryId, name, top, kind: kind?.join(STEP) ?? null, need: need ?? null }];
  });
}

/** Debts whose payments count: see `getDebtPayments`. */
export const listDebts = ({ plan }: Context) =>
  plan.budgetItems.flatMap(({ id, label, debt, amount, categoryId }, nth) =>
    debt && amount > 0 && debt.repayment?.kind !== "statement" && !isTransferCategory(plan, categoryId)
      ? [{ item: id, name: label.trim().toLowerCase(), nth }] : []);

/**
 * Fills in the shop of purchases that don't have one yet: typed in, from a bank file, or
 * renamed. Usually there are none. Rows that something else is changing wait for next time.
 */
export async function nameMerchants(db: Db, spaceId: string): Promise<void> {
  const labels = await db.query<{ label: string }>("select distinct label from transactions where merchant_id is null");
  if (labels.length === 0) return;
  const rows = labels.map(({ label }) => ({ space_id: spaceId, label, key: merchantKey(label) }));
  await insertRows(db, "merchants", { space_id: "uuid", key: "text", name: "text" },
    [...new Map(rows.map(({ key, label }) => [key, { space_id: spaceId, key, name: label.trim() }])).values()], "on conflict do nothing");
  await db.query(
    `with open as (select id, label from transactions where merchant_id is null for update skip locked)
     update transactions t set merchant_id = m.id
     from open join jsonb_to_recordset($1::jsonb) as r(label text, key text) on r.label = open.label join merchants m on m.key = r.key
     where t.id = open.id`, [JSON.stringify(rows)]);
}
