import type {
  Asset, AssetKind, BudgetCategory, BudgetLineItem, BudgetPlan, CategoryKind, DebtDetails, IncomeItem, SavedBudget, Scenario,
} from "@/types/budget";
import { insertRows, type Db } from "@/backend/db";
import { isUuid, toUuid } from "@/backend/ids";
import type { AccountKind } from "@/backend/imports/batch";
import { toAppId, toRecord, type RecordName } from "@/backend/imports/lunch-money";
import { saveRecords } from "@/backend/imports/write";
import { loadTags, saveTags } from "@/backend/tag-store";
import { isCategoryIconId } from "@/lib/category-icons";
import { getUsualRate, getWorths } from "@/lib/assets";
import { readScope } from "@/lib/date-range";
import { guessRepayment } from "@/lib/debt";
import {
  getTransferAccount, isTransferTarget, merchantKey, NOT_SPENDING, TRANSFER, transferWith, type SpendingLog, type Transaction,
} from "@/lib/spending";
import { dropLoneLinks } from "@/lib/transfers";

/**
 * The app's own state, taken apart into tables and put back together. The app
 * keeps thinking in plans; the database keeps accounts, balances and purchases
 * that outlive any plan. A debt in the plan and a card that a bank feeds are the
 * same account here, so its balance stays current in both places.
 */
export interface AppState {
  currentPlan: BudgetPlan;
  savedBudgets: SavedBudget[];
  spending: SpendingLog;
}

/** Only what changed; the rest is left alone. */
export type AppChanges = Partial<AppState> & {
  /** Present even when empty for partial writes. Absence retains legacy snapshot semantics. */
  deletedIds?: string[];
  keepRules?: boolean;
};

export class RevisionConflict extends Error {
  constructor() {
    super("Changed somewhere else since it was read");
  }
}

/** Both names of every row that has two: the app's own and the database's. */
interface Ids {
  toRow(appId: string): string;
  /** Swaps every known uuid in `value`, keys included, for the app's own id. */
  toApp<T>(value: T): T;
}

export async function readIds(db: Db, spaceId: string, includePurchases: boolean | { external?: string[]; rows?: string[] } = true): Promise<Ids> {
  const rows = await db.query<{ id: string; app_id: string | null; source: string; kind: RecordName["kind"]; external_id: string }>(`
    select id, app_id, null as source, null as kind, null as external_id from app_ids
    union all
    select coalesce(r.transaction_id, r.account_id), null, c.source, r.kind, r.external_id
    from source_records r join connections c on c.id = r.connection_id
    where coalesce(r.transaction_id, r.account_id) is not null and (r.kind = 'account' or
      (r.kind = 'transaction' and ($1 or r.external_id = any($2::text[]) or r.transaction_id = any($3::uuid[]))))`,
    [includePurchases === true, typeof includePurchases === "object" ? includePurchases.external ?? [] : [],
      typeof includePurchases === "object" ? includePurchases.rows ?? [] : []]);
  const toUuids = new Map<string, string>();
  const toAppIds = new Map<string, string>();
  for (const { id, app_id, source, kind, external_id } of rows) {
    const appId = app_id ?? toAppId({ source, kind, externalId: external_id });
    if (!appId) continue;
    toUuids.set(appId, id);
    if (!toAppIds.has(id)) toAppIds.set(id, appId);
  }
  const walk = (part: unknown): unknown => {
    if (typeof part === "string") return toAppIds.get(part) ?? part;
    if (Array.isArray(part)) return part.map(walk);
    if (typeof part !== "object" || part === null) return part;
    return Object.fromEntries(Object.entries(part).map(([key, inner]) => [toAppIds.get(key) ?? key, walk(inner)]));
  };
  return {
    toRow: (appId) => toUuids.get(appId) ?? toUuid(appId, spaceId),
    toApp: <T,>(value: T) => (toAppIds.size === 0 ? value : (walk(value) as T)),
  };
}

const APP_KIND: Record<AccountKind, AssetKind | "debt" | null> = {
  chequing: "cash", savings: "cash", brokerage: "invested", wallet: "invested", retirement: "retirement",
  property: "home", vehicle: "vehicle", other: "other",
  credit_card: "debt", line_of_credit: "debt", loan: "debt", mortgage: "debt", untracked: null,
};
const ACCOUNT_KIND: Record<AssetKind, AccountKind> = {
  cash: "savings", invested: "brokerage", retirement: "retirement", home: "property", vehicle: "vehicle", other: "other",
};
/** Things you own one of, rather than an amount of money. */
const THINGS = new Set<AssetKind>(["home", "vehicle", "other"]);

function debtKind(label: string, debt: DebtDetails): AccountKind {
  if (debt.repayment?.kind === "statement") return "credit_card";
  if (debt.repayment?.kind === "interest") return "line_of_credit";
  if (/mortgage/i.test(label)) return "mortgage";
  const guess = guessRepayment(label);
  return guess === "statement" ? "credit_card" : guess === "interest" ? "line_of_credit" : "loan";
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

/** Returns the new revision. Throws RevisionConflict if `revision` isn't the latest. */
export async function saveState(
  db: Db,
  spaceId: string,
  changes: AppChanges,
  { revision, today, seen }: {
    revision: number;
    today: string;
    /** What this device was last shown each account was worth, by app id. */
    seen?: Record<string, number>;
  },
): Promise<number> {
  const changed = [...(changes.deletedIds ?? []), ...(changes.spending?.transactions.map(row => row.id) ?? [])];
  const ids = await readIds(db, spaceId, changes.spending?.tags ? true : {
    external: changed.flatMap(id => {
      const record = toRecord(id);
      return record?.kind === "transaction" ? [record.externalId] : [];
    }),
  });
  const [before] = await db.query<{ seen: Record<string, number> | null }>("select settings->'seenAccounts' as seen from plans where is_current");
  const plan = await claimPlan(db, spaceId, ids, revision, changes.currentPlan);
  const shown = seen ? Object.entries(seen).map(([id, value]): [string, number] => [ids.toRow(id), value]) : Object.entries(before?.seen ?? {});
  if (changes.currentPlan) await savePlan(db, spaceId, ids, plan.id, changes.currentPlan, new Map(shown), today);
  if (changes.savedBudgets) await saveSavedPlans(db, spaceId, ids, changes.savedBudgets);
  if (changes.spending) await saveSpending(db, spaceId, ids, changes.spending, revision === 0, changes.deletedIds, changes.keepRules);
  await saveIds(db, spaceId, ids, changes.currentPlan, changes);
  return plan.revision;
}

/**
 * Remembers ids that aren't uuids, so the app gets back the ones it knows. One that
 * names something at a source becomes that source's record instead, so importing the
 * same thing on the server finds it here.
 */
async function saveIds(db: Db, spaceId: string, ids: Ids, plan: BudgetPlan | undefined, changes: AppChanges): Promise<void> {
  const accounts = [...(plan?.settings.assets ?? []), ...(plan?.budgetItems ?? []).filter(({ debt }) => debt)].map(({ id }) => id);
  const transactions = (changes.spending?.transactions ?? []).map(({ id }) => id);
  const records = [
    ...accounts.map((id) => ({ name: toRecord(id), account_id: ids.toRow(id) })),
    ...transactions.map((id) => ({ name: toRecord(id), transaction_id: ids.toRow(id) })),
  ].flatMap(({ name, ...row }) => (name ? [{ ...row, ...name, external_id: name.externalId }] : []));
  for (const [source, rows] of Map.groupBy(records, (row) => row.source)) {
    const [connection] = await db.query<{ id: string }>(
      `insert into connections (space_id, source) values ($1, $2)
       on conflict (space_id, source, external_id) do update set source = excluded.source returning id`, [spaceId, source]);
    for (const [kind, some] of Map.groupBy(rows, (row) => row.kind)) await saveRecords(db, spaceId, connection.id, kind, some);
  }
  const others = [
    ...(plan ? [...plan.budgetItems, ...plan.incomeItems, ...plan.categories].map(({ id }) => id) : []),
    ...accounts, ...transactions, ...(changes.savedBudgets ?? []).map(({ id }) => id),
  ];
  await insertRows(db, "app_ids", { space_id: "uuid", id: "uuid", app_id: "text" },
    [...new Set(others)].filter((id) => !isUuid(id) && !toRecord(id)).map((id) => ({ space_id: spaceId, id: ids.toRow(id), app_id: id })),
    "on conflict do nothing");
}

async function claimPlan(db: Db, spaceId: string, ids: Ids, revision: number, plan?: BudgetPlan) {
  const kept = plan && {
    ...plan.settings, assets: undefined, planId: plan.id, planCreatedAt: plan.createdAt,
    // What the app knows about, and the value it showed. Leaving one out later means it
    // was removed, and sending the same value again means nobody changed it.
    seenAccounts: Object.fromEntries(getWorths(plan).map(({ id, value }) => [ids.toRow(id), value])),
  };
  const [updated] = await db.query<{ id: string; revision: number }>(
    `update plans set revision = revision + 1, updated_at = now(),
       name = case when $2::jsonb is null then name else $3 end, settings = coalesce($2::jsonb, settings)
     where is_current and revision = $1 returning id, revision`,
    [revision, kept ? JSON.stringify(kept) : null, plan?.name ?? null]);
  if (updated) return updated;
  if (revision !== 0) throw new RevisionConflict();
  const [added] = await db.query<{ id: string; revision: number }>(
    `insert into plans (space_id, name, settings) values ($1, $2, coalesce($3::jsonb, '{}'))
     on conflict do nothing returning id, revision`,
    [spaceId, plan?.name ?? null, kept ? JSON.stringify(kept) : null]);
  if (!added) throw new RevisionConflict();
  return added;
}

interface Money {
  id: string;
  kind: AccountKind;
  units: number;
  value: number;
  holdings: number;
  is_currency: boolean;
  asset_id: string;
  rate: number | null;
  rule_rate: number | null;
}

/** The app has no overdrawn accounts and no cards with money on them: it shows those as zero. */
function toAppValue({ kind, value }: Pick<Money, "kind" | "value">): number {
  return APP_KIND[kind] === "debt" ? Math.min(0, value) : Math.max(0, value);
}

/** Whether an account is worth something else by now than this plan says. */
export async function hasMovedOn(db: Db, spaceId: string, plan: BudgetPlan): Promise<boolean> {
  const ids = await readIds(db, spaceId, false);
  const now = new Map((await readMoney(db)).map((account) => [account.id, toAppValue(account)]));
  return getWorths(plan).some(({ id, value }) => {
    const current = now.get(ids.toRow(id));
    return current !== undefined && Math.abs(current - value) >= 0.005;
  });
}

/** Every open account the app shows, with what it's worth now. */
function readMoney(db: Db) {
  return db.query<Money & { name: string; opened_on: string | null; is_linked: boolean }>(`
    select ac.id, ac.name, ac.kind, count(h.asset_id)::int as holdings,
           coalesce(sum(h.units), 0)::float8 as units, round(coalesce(sum(h.value), 0), 2)::float8 as value,
           coalesce(bool_and(a.kind = 'currency'), true) as is_currency,
           (array_agg(h.asset_id))[1] as asset_id,
           (select r.annual_rate::float8 from account_rates r where r.account_id = ac.id and r.starts_on <= current_date
             order by r.starts_on desc limit 1) as rate,
           max(pr.annual_rate)::float8 as rule_rate,
           exists (select 1 from source_records r where r.account_id = ac.id) as is_linked
    from accounts ac
    left join holdings_on(current_date) h on h.account_id = ac.id
    left join assets a on a.id = h.asset_id
    left join price_rules pr on pr.asset_id = h.asset_id and a.owner_id is not null
    where ac.closed_on is null and ac.kind <> 'untracked'
    group by ac.id order by ac.sort_order, ac.created_at, ac.id`);
}

async function savePlan(db: Db, spaceId: string, ids: Ids, planId: string, plan: BudgetPlan, seen: Map<string, number>, today: string) {
  await db.query("update categories set is_archived = true where id in (select category_id from plan_categories where plan_id = $1)", [planId]);
  await insertRows(db, "categories",
    {
      id: "uuid", space_id: "uuid", parent_id: "uuid", name: "text", kind: "text", color: "text", icon: "text",
      sort_order: "int", is_archived: "boolean",
    },
    plan.categories.map((category) => ({
      id: ids.toRow(category.id), space_id: spaceId,
      parent_id: category.parentCategoryId ? ids.toRow(category.parentCategoryId) : null,
      name: category.name, kind: category.kind ?? null, color: category.colorToken,
      icon: category.icon ?? null, sort_order: category.sortOrder, is_archived: false,
    })),
    `on conflict (id) do update set parent_id = excluded.parent_id, name = excluded.name, kind = excluded.kind,
       color = excluded.color, icon = excluded.icon, sort_order = excluded.sort_order, is_archived = false`);
  await db.query("delete from plan_categories where plan_id = $1", [planId]);
  await insertRows(db, "plan_categories",
    { space_id: "uuid", plan_id: "uuid", category_id: "uuid", target_percentage: "numeric" },
    plan.categories.map((category) => ({
      space_id: spaceId, plan_id: planId, category_id: ids.toRow(category.id), target_percentage: category.targetPercentage,
    })));

  await saveMoney(db, spaceId, ids, plan, seen, today);

  const month = `${today.slice(0, 7)}-01`;
  const items = [
    ...plan.incomeItems.map((item) => ({
      id: ids.toRow(item.id), space_id: spaceId, plan_id: planId, category_id: null, direction: "in", label: item.label,
      monthly_amount: item.amount, sort_order: item.sortOrder, account_id: null, repayment: null,
      pay: item.pay ?? null, from_pay: null, is_archived: false,
    })),
    ...plan.budgetItems.map((item) => ({
      id: ids.toRow(item.id), space_id: spaceId, plan_id: planId,
      category_id: item.categoryId ? ids.toRow(item.categoryId) : null, direction: "out", label: item.label,
      monthly_amount: item.amount, sort_order: item.sortOrder, account_id: item.debt ? ids.toRow(item.id) : null,
      repayment: item.debt?.repayment ?? null, pay: null, from_pay: item.fromPay ?? null, is_archived: false,
    })),
  ];
  await savePayments(db, items, today);
  // An item that purchases point at is kept out of sight, so they don't lose their place.
  await db.query(
    `update plan_items i set is_archived = true, account_id = null where plan_id = $1
       and not (id in (select value::uuid from jsonb_array_elements_text($2::jsonb)))`,
    [planId, JSON.stringify(items.map(({ id }) => id))]);
  await db.query(
    `delete from plan_items i where plan_id = $1 and is_archived
       and not exists (select 1 from transactions t where t.plan_item_id = i.id)
       and not exists (select 1 from merchants m where m.plan_item_id = i.id)
       -- Part of what an earlier month's plan said.
       and not exists (select 1 from plan_item_history h where h.plan_item_id = i.id and h.starts_on < $2)`, [planId, month]);
  await insertRows(db, "plan_items",
    {
      id: "uuid", space_id: "uuid", plan_id: "uuid", category_id: "uuid", direction: "text", label: "text",
      monthly_amount: "numeric", sort_order: "int", account_id: "uuid", repayment: "jsonb", pay: "jsonb",
      from_pay: "jsonb", is_archived: "boolean",
    }, items,
    `on conflict (id) do update set category_id = excluded.category_id, label = excluded.label,
       monthly_amount = excluded.monthly_amount, sort_order = excluded.sort_order, account_id = excluded.account_id,
       repayment = excluded.repayment, pay = excluded.pay, from_pay = excluded.from_pay, is_archived = false`);

  await recordPlanHistory(db, planId, month);

  await db.query("delete from scenarios where plan_id = $1", [planId]);
  await insertRows(db, "scenarios",
    { id: "uuid", space_id: "uuid", plan_id: "uuid", sort_order: "int", label: "text", document: "jsonb" },
    (plan.scenarios ?? []).map((scenario, index) => ({
      id: ids.toRow(scenario.id), space_id: spaceId, plan_id: planId, sort_order: index, label: scenario.label, document: scenario,
    })));
}

/** What a month's plan said, for everything that changed. */
export async function recordPlanHistory(db: Db, planId: string, month: string) {
  // One line per change, at most one a month: the last word on what that month's plan was.
  await db.query(
    `insert into plan_item_history (space_id, plan_item_id, starts_on, monthly_amount, category_id)
     select i.space_id, i.id, $2, case when not i.is_archived then i.monthly_amount end, i.category_id
     from plan_items i
     left join lateral (
       select monthly_amount, category_id from plan_item_history where plan_item_id = i.id and starts_on <= $2 order by starts_on desc limit 1
     ) h on true
     where i.plan_id = $1
       and case when i.is_archived then h.monthly_amount is not null
                else (h.monthly_amount, h.category_id) is distinct from (i.monthly_amount, i.category_id) end
     on conflict (plan_item_id, starts_on) do update set monthly_amount = excluded.monthly_amount, category_id = excluded.category_id`,
    [planId, month]);
}

/**
 * Someone who changes what a loan costs a month pays that from now on. A line that covers
 * more than the loan, such as its insurance, says nothing about the loan itself.
 */
async function savePayments(db: Db, items: { id: string; account_id: string | null; repayment: unknown; monthly_amount: number }[], today: string) {
  const paid = items.filter((item) => item.account_id && !item.repayment && item.monthly_amount > 0).map(({ id, monthly_amount }) => ({ id, amount: monthly_amount }));
  if (paid.length === 0) return;
  const changed = await db.query<{ account_id: string }>(
    `insert into loan_payments (space_id, account_id, starts_on, payment, payments_per_year)
     select i.space_id, i.id, $2, round(w.amount * 12 / p.payments_per_year, 2), p.payments_per_year
     from jsonb_to_recordset($1::jsonb) as w(id uuid, amount numeric)
     join plan_items i on i.id = w.id and i.account_id = w.id and i.repayment is null and i.monthly_amount <> w.amount
     join accounts ac on ac.id = w.id and ac.kind <> 'line_of_credit' and ac.closed_on is null
     cross join lateral (select payment * payments_per_year / 12 as monthly, payments_per_year from loan_payments
       where account_id = w.id and starts_on <= $2 order by starts_on desc limit 1) p
     where abs(p.monthly - w.amount) >= 1 and (i.monthly_amount = 0 or abs(p.monthly - i.monthly_amount) < 0.01)
     on conflict (account_id, starts_on) do update set payment = excluded.payment returning account_id`, [JSON.stringify(paid), today]);
  // Undone the same day: then nothing changed.
  await db.query(
    `delete from loan_payments n where n.starts_on = $2 and n.account_id = any($1::uuid[]) and abs(n.payment - (
       select payment from loan_payments b where b.account_id = n.account_id and b.starts_on < n.starts_on order by b.starts_on desc limit 1)) < 0.01`,
    [changed.map(({ account_id }) => account_id), today]);
}

/** The plan's assets and debts, written as facts about accounts as of today. */
async function saveMoney(db: Db, spaceId: string, ids: Ids, plan: BudgetPlan, seen: Map<string, number>, today: string) {
  const current = new Map((await readMoney(db)).map((account) => [account.id, account]));
  const [money] = await db.query<{ id: string }>(
    "select a.id from assets a join spaces me on me.base_currency = a.symbol where a.kind = 'currency' and me.id = $1", [spaceId]);
  const wanted = [
    ...(plan.settings.assets ?? []).map((asset) => ({
      id: ids.toRow(asset.id), source: toRecord(asset.id)?.source, name: asset.label, value: asset.value, rate: asset.annualRate ?? null,
      kind: ACCOUNT_KIND[asset.kind], isThing: THINGS.has(asset.kind), appKind: asset.kind as AssetKind | "debt",
      usualRate: getUsualRate(asset.kind, plan.settings) as number | null,
    })),
    ...plan.budgetItems.flatMap((item) =>
      item.debt
        ? [{
            id: ids.toRow(item.id), source: toRecord(item.id)?.source, name: item.label, value: -item.debt.balance, rate: item.debt.annualRate,
            kind: debtKind(item.label, item.debt), isThing: false, appKind: "debt" as const, usualRate: null,
          }]
        : [],
    ),
  ];
  const kept = new Set(wanted.map(({ id }) => id));
  // Left out of the plan means gone; its past stays part of net worth. One the app
  // never saw, such as a fresh import, is only news to it.
  const gone = [...current.values()].filter(({ id }) => seen.has(id) && !kept.has(id)).map(({ id }) => id);
  if (gone.length > 0) {
    await db.query("update accounts set closed_on = $2 where id in (select value::uuid from jsonb_array_elements_text($1::jsonb))", [JSON.stringify(gone), today]);
  }
  await insertRows(db, "accounts", { id: "uuid", space_id: "uuid", name: "text", kind: "text", sort_order: "int" },
    wanted.map(({ id, name, kind }, index) => {
      const known = current.get(id);
      // A bank knows chequing from savings; the app only knows it's cash.
      const isSame = known && APP_KIND[known.kind] === APP_KIND[kind];
      return { id, space_id: spaceId, name, kind: isSame ? known.kind : kind, sort_order: index };
    }),
    "on conflict (id) do update set name = excluded.name, kind = excluded.kind, sort_order = excluded.sort_order, closed_on = null");

  const balances: object[] = [];
  const things: object[] = [];
  const prices: object[] = [];
  const rates: object[] = [];
  const rules: object[] = [];
  for (const account of wanted) {
    const known = current.get(account.id);
    const isNews = (value: number | undefined) => value === undefined || Math.abs(value - account.value) >= 0.005;
    // A loan or a car moves on by itself, so a device can send what it was worth when it
    // last looked. That isn't someone saying what it's worth today.
    const isChanged = isNews(known && toAppValue(known)) && isNews(seen.get(account.id));
    // The first figure for an account the app imported is the source's, so its next one replaces it.
    const source = (!known && account.source) || "person";
    const row = { space_id: spaceId, account_id: account.id, on_date: today, source };
    // A home or car that a feed only gives a value for stays an amount of money.
    const isAmount = known !== undefined && known.holdings > 0 && known.is_currency;
    if (account.isThing && !isAmount) {
      const assetId = known?.asset_id ?? account.id;
      if (!known?.asset_id) {
        things.push({
          id: assetId, owner_id: spaceId, name: account.name, quote: "CAD",
          kind: account.appKind === "home" ? "property" : account.appKind,
        });
        balances.push({ ...row, asset_id: assetId, units: 1 });
      }
      if (isChanged) prices.push({ asset_id: assetId, on_date: today, price: Math.max(0, account.value), source: "person" });
      // The app leaves out a rate that is the usual one, so a missing one isn't "none".
      const rate = account.rate ?? (known && known.rule_rate !== null ? account.usualRate : null);
      if (rate !== null && rate !== known?.rule_rate) rules.push({ asset_id: assetId, method: "growth", annual_rate: rate });
      continue;
    }
    // An account holding shares or coins is worth what they're worth; one figure can't say which changed.
    if (isChanged && (!known || known.holdings === 0 || (known.holdings === 1 && known.is_currency))) {
      balances.push({ ...row, asset_id: known?.asset_id ?? money.id, units: account.value });
    }
    const rate = account.rate ?? (known && known.rate !== null ? account.usualRate : null);
    if (rate !== null && rate !== known?.rate) {
      rates.push({ space_id: spaceId, account_id: account.id, starts_on: today, annual_rate: rate });
    }
  }
  await insertRows(db, "assets", { id: "uuid", owner_id: "uuid", kind: "text", name: "text", quote: "text" }, things,
    "on conflict (id) do update set name = excluded.name");
  await insertRows(db, "prices", { asset_id: "uuid", on_date: "date", price: "numeric", source: "text" }, prices,
    "on conflict (asset_id, on_date) do update set price = excluded.price, source = excluded.source, is_estimate = false");
  await insertRows(db, "price_rules", { asset_id: "uuid", method: "text", annual_rate: "numeric" }, rules,
    "on conflict (asset_id) do update set method = excluded.method, annual_rate = excluded.annual_rate");
  await insertRows(db, "balances",
    { space_id: "uuid", account_id: "uuid", asset_id: "uuid", on_date: "date", units: "numeric", source: "text" }, balances,
    "on conflict (account_id, asset_id, on_date) do update set units = excluded.units, source = excluded.source, is_estimate = false");
  await insertRows(db, "account_rates", { space_id: "uuid", account_id: "uuid", starts_on: "date", annual_rate: "numeric" }, rates,
    "on conflict (account_id, starts_on) do update set annual_rate = excluded.annual_rate");
}

async function saveSavedPlans(db: Db, spaceId: string, ids: Ids, saved: SavedBudget[]) {
  await db.query("delete from saved_plans where not (id in (select value::uuid from jsonb_array_elements_text($1::jsonb)))",
    [JSON.stringify(saved.map(({ id }) => ids.toRow(id)))]);
  await insertRows(db, "saved_plans",
    { id: "uuid", space_id: "uuid", name: "text", document: "jsonb", created_at: "timestamptz", modified_at: "timestamptz" },
    saved.map(({ id, name, createdAt, lastModifiedAt, data, scenarios }) => ({
      id: ids.toRow(id), space_id: spaceId, name, document: { data, scenarios }, created_at: createdAt, modified_at: lastModifiedAt,
    })),
    "on conflict (id) do update set name = excluded.name, document = excluded.document, modified_at = excluded.modified_at");
}

async function saveSpending(db: Db, spaceId: string, ids: Ids, log: SpendingLog, isFirst: boolean, deletedIds?: string[], keepRules = false) {
  // Targets from plans that aren't open any more have names but no row. Give them one.
  const known = new Set((await db.query<{ id: string }>("select id from categories union all select id from plan_items")).map(({ id }) => id));
  const lost = Object.entries(log.names).filter(([id, names]) => names.length > 0 && !known.has(ids.toRow(id)));
  const parents = new Map<string, string>();
  const added: object[] = [];
  for (const [id, names] of lost) {
    let parent: string | null = null;
    names.forEach((name, index) => {
      const isLast = index === names.length - 1;
      const path = names.slice(0, index + 1).join("\n");
      const row = isLast ? ids.toRow(id) : (parents.get(path) ?? toUuid(path, spaceId));
      if (!known.has(row)) {
        known.add(row);
        added.push({ id: row, space_id: spaceId, parent_id: parent, name, is_archived: true });
      }
      if (!isLast) parents.set(path, row);
      parent = row;
    });
  }
  await insertRows(db, "categories", { id: "uuid", space_id: "uuid", parent_id: "uuid", name: "text", is_archived: "boolean" }, added);

  const items = new Map((await db.query<{ id: string; category_id: string | null }>("select id, category_id from plan_items")).map((item) => [item.id, item]));
  const accountIds = new Set((await db.query<{ id: string }>("select id from accounts")).map(({ id }) => id));
  const place = (target: string | undefined) => {
    const other = getTransferAccount(target);
    const other_account_id = other && accountIds.has(ids.toRow(other)) ? ids.toRow(other) : null;
    const id = target && target !== NOT_SPENDING && !isTransferTarget(target) ? ids.toRow(target) : null;
    if (!id || !known.has(id)) return { plan_item_id: null, category_id: null, other_account_id };
    const item = items.get(id);
    return item
      ? { plan_item_id: id, category_id: item.category_id, other_account_id }
      : { plan_item_id: null, category_id: id, other_account_id };
  };

  const inbox = toUuid("purchases", spaceId);
  await db.query(
    "insert into accounts (id, space_id, name, kind) values ($1, $2, 'Purchases', 'untracked') on conflict do nothing", [inbox, spaceId]);
  const rows = log.transactions.map((transaction) => ({
    id: ids.toRow(transaction.id), on_date: transaction.date, units: -transaction.amount || 0, label: transaction.label,
    kind: isTransferTarget(transaction.target) ? "transfer" : transaction.target === NOT_SPENDING ? "other" : "spending",
    ...place(transaction.target), event_id: transaction.link ? ids.toRow(transaction.link) : null,
    // The app keeps which shops always go in one place; anything else was somebody's choice.
    sorted_by: !transaction.target ? null : log.rules[merchantKey(transaction.label)] === transaction.target ? "rule" : "person",
    source_category: transaction.category ?? null, note: transaction.note ?? null,
  }));
  await db.query(`
    with wanted as (
      select * from jsonb_to_recordset($1::jsonb) as r(
        id uuid, on_date date, units numeric, label text, kind text, plan_item_id uuid, category_id uuid,
        other_account_id uuid, event_id uuid, sorted_by text, source_category text, note text)
    ),
    removed as (
      delete from transactions t using assets a
      where a.id = t.asset_id and a.kind = 'currency' and t.kind not in ('trade', 'opening')
        and not $4 and ($5::uuid[] is null or t.id = any($5)) and not exists (select 1 from wanted w where w.id = t.id)
    )
    insert into transactions (id, space_id, account_id, asset_id, on_date, units, label, kind, plan_item_id, category_id, other_account_id, event_id, sorted_by, source_category, note)
    select w.id, $2, $3, (select a.id from assets a join spaces me on me.base_currency = a.symbol where a.kind = 'currency' and me.id = $2),
           w.on_date, w.units, w.label, w.kind, w.plan_item_id, w.category_id, w.other_account_id, w.event_id,
           w.sorted_by, w.source_category, w.note
    from wanted w
    on conflict (id) do update set on_date = excluded.on_date, label = excluded.label,
      -- The app shows a foreign purchase in the space's currency. Sent back as it was, neither changes.
      units = case when coalesce(transactions.base_units, transactions.units) = excluded.units then transactions.units
                   when coalesce(transactions.base_units, 0) = 0 then excluded.units
                   else round(transactions.units * excluded.units / transactions.base_units, 4) end,
      base_units = case when transactions.base_units is not null then excluded.units end,
      plan_item_id = excluded.plan_item_id, category_id = excluded.category_id,
      other_account_id = excluded.other_account_id, event_id = excluded.event_id,
      -- Someone took these two apart, so an import shouldn't put them together again.
      is_paired = transactions.is_paired or (transactions.event_id is not null and excluded.event_id is null),
      sorted_by = case when (transactions.plan_item_id, transactions.category_id) is distinct from (excluded.plan_item_id, excluded.category_id)
                       then excluded.sorted_by else transactions.sorted_by end,
      source_category = coalesce(excluded.source_category, transactions.source_category),
      note = coalesce(excluded.note, transactions.note),
      -- "Not spending" covers pay, interest and more; keep whichever it was.
      kind = case when excluded.kind = 'other' and transactions.kind not in ('spending', 'transfer') then transactions.kind else excluded.kind end
      where (transactions.on_date, coalesce(transactions.base_units, transactions.units), transactions.label, transactions.plan_item_id, transactions.category_id, transactions.other_account_id, transactions.event_id,
             case when transactions.kind in ('spending', 'transfer') then transactions.kind else 'other' end,
             coalesce(excluded.source_category, transactions.source_category), coalesce(excluded.note, transactions.note))
        is distinct from (excluded.on_date, excluded.units, excluded.label, excluded.plan_item_id, excluded.category_id, excluded.other_account_id, excluded.event_id, excluded.kind, transactions.source_category, transactions.note)`,
    [JSON.stringify(rows), spaceId, inbox, isFirst, deletedIds?.map(ids.toRow) ?? null]);
  // An app saving for the first time hasn't seen what was imported here before it. Its
  // next save has to read that first, or it would count as removed.
  if (isFirst) {
    await db.query(
      "update plans set revision = revision + 1 where is_current and exists (select 1 from transactions where id <> all ($1::uuid[]))",
      [rows.map(({ id }) => id)]);
  }

  if (!keepRules) {
    await db.query("update merchants set category_id = null, plan_item_id = null, is_spending = true, is_transfer = false, other_account_id = null");
    await insertRows(db, "merchants",
      { space_id: "uuid", key: "text", name: "text", category_id: "uuid", plan_item_id: "uuid", is_spending: "boolean", is_transfer: "boolean", other_account_id: "uuid" },
      Object.entries(log.rules).map(([key, target]) => ({
        space_id: spaceId, key, name: key, is_spending: target !== NOT_SPENDING && !isTransferTarget(target), is_transfer: isTransferTarget(target), ...place(target),
      })),
      `on conflict (space_id, key) do update set category_id = excluded.category_id,
         plan_item_id = excluded.plan_item_id, is_spending = excluded.is_spending, is_transfer = excluded.is_transfer,
         other_account_id = excluded.other_account_id`);
  }
  if (log.tags) await saveTags(db, spaceId, log.tags, ids.toRow);
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export interface StoredState extends AppState {
  revision: number;
  /** Anything a device saw before this revision was wiped since. */
  freshFrom: number | null;
}

/** Null when nothing has been stored yet. */
export interface PurchasePage {
  /** One, or several as 2026-10..2026-12. */
  month: string | null;
  offset: number;
  limit: number;
  /** Only these, by the app's ids. */
  ids?: string[];
}

export async function loadState(db: Db, spaceId: string, includePurchases = true, page?: PurchasePage): Promise<StoredState | null> {
  const [row] = await db.query<{
    id: string; name: string | null; revision: number; fresh_from: number | null; updated_at: string | Date;
    settings: BudgetPlan["settings"] & { planId?: string; planCreatedAt?: string; seenAccounts?: Record<string, number> };
  }>("select id, name, revision, fresh_from, settings, updated_at from plans where is_current");
  if (!row) return null;

  const categories = await db.query<{
    id: string; name: string; kind: CategoryKind | null; color: string | null; icon: string | null;
    sort_order: number; parent_id: string | null; target: number | null;
  }>(`select c.id, c.name, c.kind, c.color, c.icon, c.sort_order, c.parent_id, pc.target_percentage::float8 as target
      from categories c left join plan_categories pc on pc.category_id = c.id and pc.plan_id = $1
      order by c.sort_order, c.id`, [row.id]);
  const items = await db.query<{
    id: string; category_id: string | null; direction: "in" | "out"; label: string; amount: number;
    sort_order: number; account_id: string | null; repayment: DebtDetails["repayment"] | null;
    pay: IncomeItem["pay"] | null; from_pay: BudgetLineItem["fromPay"] | null; is_archived: boolean;
  }>(`select id, category_id, direction, label, monthly_amount::float8 as amount, sort_order, account_id,
             repayment, pay, from_pay, is_archived
      from plan_items where plan_id = $1 order by sort_order, id`, [row.id]);
  const money = await readMoney(db);
  const { planId, planCreatedAt, ...settings } = row.settings;
  delete settings.seenAccounts;

  // An empty account that a source lists says nothing about the plan, until it's been in it.
  const isShown = (account: (typeof money)[number]) =>
    !account.is_linked || Math.abs(account.value) >= 0.005 || row.settings.seenAccounts?.[account.id] !== undefined;
  const accounts = new Map(money.map((account) => [account.id, account]));
  const debtOf = (account: Money): DebtDetails => ({ balance: Math.abs(toAppValue(account)), annualRate: account.rate ?? 0 });
  const live = items.filter((item) => !item.is_archived);
  const budgetItems: BudgetLineItem[] = live.filter(({ direction }) => direction === "out").map((item) => {
    const account = item.account_id ? accounts.get(item.account_id) : undefined;
    return {
      id: item.id, label: item.label, amount: item.amount, categoryId: item.category_id, sortOrder: item.sort_order,
      ...(item.from_pay ? { fromPay: item.from_pay } : {}),
      ...(account ? { debt: { ...debtOf(account), ...(item.repayment ? { repayment: item.repayment } : {}) } } : {}),
    };
  });
  // A card or loan that a bank told us about, and the plan hasn't heard of yet.
  const planned = new Set(live.map(({ account_id }) => account_id));
  for (const account of money) {
    if (APP_KIND[account.kind] !== "debt" || planned.has(account.id) || !isShown(account)) continue;
    budgetItems.push({
      id: account.id, label: account.name, amount: 0, categoryId: null, sortOrder: budgetItems.length,
      debt: { ...debtOf(account), ...(account.kind === "credit_card" ? { repayment: { kind: "statement", isAssumed: true } } : {}) },
    });
  }
  const assets: Asset[] = money.flatMap((account) => {
    const kind = APP_KIND[account.kind];
    if (!kind || kind === "debt" || !isShown(account)) return [];
    const rate = THINGS.has(kind) && !account.is_currency ? account.rule_rate : account.rate;
    return [{
      id: account.id, label: account.name, kind, value: toAppValue(account),
      ...(rate !== null && rate !== getUsualRate(kind, settings) ? { annualRate: rate } : {}),
    }];
  });

  const inPlan = categories.filter(({ target }) => target !== null);
  const scenarios = await db.query<{ document: Scenario }>("select document from scenarios where plan_id = $1 order by sort_order", [row.id]);
  const currentPlan: BudgetPlan = {
    id: planId ?? row.id, name: row.name ?? undefined, schemaVersion: 3,
    incomeItems: live.filter(({ direction }) => direction === "in").map((item) => ({
      id: item.id, label: item.label, amount: item.amount, sortOrder: item.sort_order, ...(item.pay ? { pay: item.pay } : {}),
    })),
    categories: inPlan.map((category): BudgetCategory => ({
      id: category.id, name: category.name, targetPercentage: category.target!, colorToken: category.color ?? "#64748b",
      sortOrder: category.sort_order, parentCategoryId: category.parent_id,
      ...(category.kind ? { kind: category.kind } : {}), ...(isCategoryIconId(category.icon) ? { icon: category.icon } : {}),
    })),
    budgetItems,
    settings: { ...settings, ...(assets.length > 0 ? { assets } : {}) },
    ...(scenarios.length > 0 ? { scenarios: scenarios.map(({ document }) => document) } : {}),
    selectedCategoryId: null, createdAt: planCreatedAt, updatedAt: new Date(row.updated_at).toISOString(),
  };

  const saved = await db.query<{
    id: string; name: string; document: Pick<SavedBudget, "data" | "scenarios">; created_at: string; modified_at: string;
  }>("select id, name, document, created_at, modified_at from saved_plans order by created_at, id");

  const ids = await readIds(db, spaceId, page ? { external: page.ids?.flatMap((id) => toRecord(id)?.externalId ?? []) } : includePurchases);
  const spending = await loadSpending(db, ids, categories, items, includePurchases, page);
  const purchaseIds = page ? await readIds(db, spaceId, {
    rows: [...spending.transactions.map(row => row.id), ...Object.keys(spending.tags?.own ?? {})],
  }) : ids;
  return {
    revision: row.revision,
    freshFrom: row.fresh_from,
    currentPlan: ids.toApp(currentPlan),
    savedBudgets: saved.map(({ id, name, document, created_at, modified_at }) => ({
      id: ids.toApp(id), name, ...document, createdAt: new Date(created_at).toISOString(), lastModifiedAt: new Date(modified_at).toISOString(),
    })),
    spending: purchaseIds.toApp(spending),
  };
}

function purchaseRows(db: Db, page?: PurchasePage, rowIds?: string[]) {
  const months = page?.month ? readScope(page.month) : null;
  if (page?.month && !months) throw new Error("Not a month");
  return db.query<{ id: string; date: string; label: string; amount: number; kind: string; target: string | null; category: string | null; note: string | null; account: string | null; link: string | null; other: string | null }>(`
    select t.id, t.on_date as date, t.label, -coalesce(t.base_units, t.units)::float8 as amount, t.kind, t.source_category as category, t.note, coalesce(t.plan_item_id, t.category_id) as target,
           case when ac.kind <> 'untracked' then t.account_id end as account, t.event_id as link, t.other_account_id as other
    from transactions t join assets a on a.id = t.asset_id join accounts ac on ac.id = t.account_id
    where a.kind = 'currency' and t.kind not in ('trade', 'opening')
      and ($1::date is null or (t.on_date >= $1::date and t.on_date < $5::date + interval '1 month'))
      and ($4::uuid[] is null or t.id = any($4))
    order by t.on_date, t.created_at, t.id limit $2 offset $3`,
    [months && months.first + "-01", page?.limit ?? null, page?.offset ?? 0, rowIds ?? null, months && months.last + "-01"]);
}

/** Only the rows and paths needed to resolve their targets, including archived ones. */
export async function loadPurchasePage(db: Db, spaceId: string, page: PurchasePage) {
  const rows = await purchaseRows(db, { ...page, limit: page.limit + 1 });
  const next = rows.length > page.limit ? page.offset + page.limit : null;
  if (next) rows.pop();
  if (!rows.length) return { transactions: [], names: {}, next };
  const ids = await readIds(db, spaceId, { rows: rows.map(row => row.id) });
  const targets = rows.flatMap(row => row.target ? [row.target] : []);
  const items = targets.length ? await db.query<{ id: string; label: string; category_id: string | null }>(
    "select id, label, category_id from plan_items where id = any($1::uuid[])", [targets]) : [];
  const categories = targets.length ? await db.query<{ id: string; name: string; parent_id: string | null }>(
    "select id, name, parent_id from categories") : [];
  const { transactions, names } = describeRows(ids, rows, categories, items, []);
  return ids.toApp({ transactions, names, next });
}

async function loadSpending(
  db: Db,
  ids: Ids,
  categories: { id: string; name: string; parent_id: string | null }[],
  items: { id: string; label: string; category_id: string | null }[],
  includePurchases: boolean,
  page?: PurchasePage,
): Promise<SpendingLog> {
  const transactions = includePurchases ? await purchaseRows(db, page, page?.ids?.map(ids.toRow)) : [];
  const rules = await db.query<{ key: string; target: string | null; is_spending: boolean; is_transfer: boolean; other: string | null }>(
    `select key, coalesce(plan_item_id, category_id) as target, is_spending, is_transfer, other_account_id as other from merchants
     where plan_item_id is not null or category_id is not null or not is_spending`);

  const tags = includePurchases && !page?.offset ? await loadTags(db) : undefined;
  const accounts = await db.query<{ id: string; name: string }>(
    "select id, name from accounts ac where kind <> 'untracked' and exists (select 1 from transactions t where t.account_id = ac.id)");
  const result = describeRows(ids, transactions, categories, items, rules);
  // Transfer partners can cross page boundaries. Only prune after joining complete pages.
  if (!page) result.transactions = dropLoneLinks(result.transactions);
  return {
    ...result,
    ...(accounts.length > 0 && { accounts: Object.fromEntries(accounts.map(({ id, name }) => [id, name])) }),
    ...(tags && { tags }),
  };
}

function describeRows(
  ids: Ids,
  transactions: Awaited<ReturnType<typeof purchaseRows>>,
  categories: { id: string; name: string; parent_id: string | null }[],
  items: { id: string; label: string; category_id: string | null }[],
  rules: { key: string; target: string | null; is_spending: boolean; is_transfer: boolean; other: string | null }[],
): SpendingLog {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const pathOf = (id: string | null): string[] => {
    const category = id ? byId.get(id) : undefined;
    return category ? [...pathOf(category.parent_id), category.name] : [];
  };
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const names: SpendingLog["names"] = {};
  for (const target of new Set([...transactions, ...rules].map((row) => row.target))) {
    if (!target) continue;
    const item = itemsById.get(target);
    names[target] = item ? [...pathOf(item.category_id), item.label] : pathOf(target);
  }
  // An account's id inside a target isn't a value of its own, so it's swapped here.
  const transferTo = (other: string | null) => (other ? transferWith(ids.toApp(other)) : TRANSFER);
  return {
    // The other line of a trade isn't one the app knows.
    transactions: transactions.map(({ id, date, label, amount, kind, target, category, note, account, link, other }): Transaction => {
      const sorted = kind === "spending" ? target : kind === "transfer" ? transferTo(other) : NOT_SPENDING;
      return {
        id, date, label, amount: amount || 0, ...(sorted ? { target: sorted } : {}), ...(category ? { category } : {}),
        ...(note ? { note } : {}), ...(account ? { account } : {}), ...(link ? { link } : {}),
      };
    }),
    rules: Object.fromEntries(rules.map(({ key, target, is_spending, is_transfer, other }) =>
      [key, is_transfer ? transferTo(other) : is_spending ? target! : NOT_SPENDING])),
    names,
  };
}
