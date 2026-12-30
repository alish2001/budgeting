import type { AssetKind, BudgetLineItem, BudgetPlan, Scenario } from "@/types/budget";
import { playInLab, pointAt, showInExplore } from "@/lib/assistant/stage";
import { describeScreen, findPurchases, getShopKeys, listShops, Refs, summarizePurchases } from "@/lib/assistant/look";
import type { ToolInput, ToolName, ToolResult } from "@/lib/assistant/tools";
import { getNetWorth, getNetWorthOutlook, guessAssetKind } from "@/lib/assets";
import { localToday } from "@/lib/bank-csv";
import type { BudgetContextType } from "@/lib/budget-context";
import { createId, getCategoryPath, getSubtreeCategoryIds, getTotalIncome, hasPlanData, isSavingsCategory } from "@/lib/budget-plan";
import { setCollapsed } from "@/lib/collapsed-sections";
import { getInterestPlusExtra, suggestDebtCategory } from "@/lib/debt";
import {
  addMonths,
  buyNow,
  createBlankScenario,
  getCost,
  getMonthsToSave,
  monthName,
  simulate,
  summarizeLoan,
  toMonthKey,
  type ScenarioTemplate,
} from "@/lib/lab";
import { avoidTints, getStartTint, tintOf } from "@/lib/lab-colors";
import { getLabBasis, getProjection } from "@/lib/lab-share";
import { getMonthlyContribution, projectNetWorth } from "@/lib/projection";
import { createResolver, merchantKey, NOT_SPENDING, removeTransactions, sortTransaction } from "@/lib/spending";
import { retag, type ShopTags } from "@/lib/spending-tags";
import { openTransactions, setDashboardView, type DashboardView } from "@/lib/url-state";
import { formatMoney, formatWholeMoney } from "@/lib/utils";

/** What the person is asked before something happens. */
export interface Question {
  title: string;
  lines: string[];
  yes: string;
}

export interface Host {
  /** As it is now, after everything that has been done so far. */
  budget: () => BudgetContextType;
  /** Runs a change and has the page show it before going on. */
  apply: (change: () => void) => void;
  ask: (question: Question) => Promise<boolean>;
  /** The person wants a say in every change. */
  isManual: () => boolean;
  page: () => DashboardView;
  wait: (ms: number) => Promise<void>;
  isStopped: () => boolean;
}

/** A change, worked out but not made yet. */
interface Job {
  page?: () => void;
  question: string;
  lines: string[];
  yes?: string;
  alwaysAsks?: boolean;
  /** One at a time, so they can be watched. Each says what to point at. */
  steps: (() => string | null | void)[];
  did: string;
  details?: () => Record<string, unknown>;
}

class Problem extends Error {}

/** Quick, but still something you can follow. A long list goes faster. */
const paceOf = (count: number) => Math.min(260, 3_200 / Math.max(1, count));
const PAGE_CHANGE_MS = 320;
const cents = (value: number) => Math.round(value * 100) / 100;
const MONTHLY = { week: 52 / 12, "two weeks": 26 / 12, month: 1, year: 1 / 12 };
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
/** "Rent", or "3 items". */
const nameSome = (names: string[], many: string) => (names.length === 1 ? names[0] : `${names.length} ${many}`);
const rowOf = (id: string) => `[data-row-id="${id}"]`;
const sectionOf = (id: string) => `#category-${id}`;

const VIEW_NAMES: Record<DashboardView, string> = {
  plan: "Plan", flow: "Flow", future: "Future", lab: "Lab", transactions: "Transactions", explore: "Explore", settings: "Settings",
};

export function createDriver(host: Host) {
  const refs = new Refs();
  const plan = () => host.budget().state;
  const log = () => host.budget().spending;

  const goTo = (page: DashboardView) => () => setDashboardView(page);

  // -------------------------------------------------------------------------
  // Finding what is meant
  // -------------------------------------------------------------------------

  function findCategory(said: string): string {
    const found = refs.find(said);
    if (found?.kind === "c" && plan().categories.some(({ id }) => id === found.id)) return found.id;
    const wanted = said.trim().toLowerCase();
    const named = plan().categories.filter(({ id, name }) =>
      name.toLowerCase() === wanted || getCategoryPath(plan(), id).map((category) => category.name).join(" › ").toLowerCase() === wanted);
    // The one made last is the one just talked about
    if (named.length > 0) return named.at(-1)!.id;
    throw new Problem(`There’s no category called ${said}. There are: ${plan().categories.map(({ name }) => name).join(", ")}.`);
  }

  function findTarget(said: string): string {
    if (/^not spending$/i.test(said.trim())) return NOT_SPENDING;
    const found = refs.find(said);
    if (found?.kind === "i") return found.id;
    if (!found) {
      const wanted = said.trim().toLowerCase().split(" › ").at(-1);
      const item = plan().budgetItems.find(({ label, fromPay }) => !fromPay && label.toLowerCase() === wanted);
      if (item) return item.id;
    }
    return findCategory(said);
  }

  const findItem = (id: string): BudgetLineItem => {
    const item = plan().budgetItems.find((candidate) => candidate.id === id);
    if (!item) throw new Problem("That item isn’t in the plan any more.");
    return item;
  };

  const nameOfTarget = (target: string) =>
    target === NOT_SPENDING ? "Not spending"
      : plan().budgetItems.find(({ id }) => id === target)?.label ?? plan().categories.find(({ id }) => id === target)?.name ?? "";

  function openSection(categoryId: string | null): void {
    if (categoryId) setCollapsed(getCategoryPath(plan(), categoryId).map(({ id }) => id), false);
  }

  /** The id of whatever a change added. */
  function added(idsOf: (state: BudgetPlan) => string[], make: () => void): string {
    const before = new Set(idsOf(plan()));
    host.apply(make);
    return idsOf(plan()).find((id) => !before.has(id)) ?? "";
  }

  // -------------------------------------------------------------------------
  // Changes
  // -------------------------------------------------------------------------

  const jobs = {
    add_items({ items }: ToolInput<"add_items">): Job {
      const madeRefs: string[] = [];
      const ready = items.map(({ name, amount, every = "month", to }) => ({
        name, monthly: cents(amount * MONTHLY[every]), isIncome: /^income$/i.test(to.trim()), to,
      }));
      for (const { isIncome, to } of ready) if (!isIncome) findCategory(to);
      return {
        page: goTo("plan"),
        question: `Add ${nameSome(ready.map(({ name }) => name), "items")} to your plan?`,
        lines: ready.map(({ name, monthly, to, isIncome }) => `${name}, ${formatMoney(monthly)} a month, in ${isIncome ? "Income" : nameOfTarget(findCategory(to))}`),
        steps: ready.map(({ name, monthly, isIncome, to }) => () => {
          if (isIncome) {
            setCollapsed(["income"], false);
            const id = added((state) => state.incomeItems.map((item) => item.id), () => host.budget().addIncomeItem(name, monthly));
            madeRefs.push(refs.of("n", id));
            return rowOf(id);
          }
          const categoryId = findCategory(to);
          openSection(categoryId);
          const id = added((state) => state.budgetItems.map((item) => item.id), () => host.budget().addBudgetItem(categoryId, name, monthly));
          madeRefs.push(refs.of("i", id));
          return rowOf(id);
        }),
        did: `Added ${nameSome(ready.map(({ name }) => name), "items")}`,
        details: () => ({ refs: madeRefs, leftOverEachMonth: cents(host.budget().getUnbudgetedAmount()) }),
      };
    },

    change_items({ changes }: ToolInput<"change_items">): Job {
      const ready = changes.map((entry) => {
        const found = refs.find(entry.ref);
        if (found?.kind !== "n" && found?.kind !== "i") throw new Problem(`${entry.ref} isn’t an item in the plan.`);
        if (found.kind === "n") {
          const item = plan().incomeItems.find(({ id }) => id === found.id);
          if (!item) throw new Problem("That income isn’t in the plan any more.");
          if (item.pay) throw new Problem(`${item.label} is worked out from a salary before tax. The person has to change it by tapping it on Plan.`);
          return { ...entry, ...found, item };
        }
        const item = findItem(found.id);
        if (item.fromPay) throw new Problem(`${item.label} comes straight out of a salary. The person has to change the salary itself, by tapping it on Plan.`);
        if (item.debt && entry.monthly !== undefined) throw new Problem(`${item.label} pays off a debt: use change_debts.`);
        if (entry.to && !/^none$/i.test(entry.to)) findCategory(entry.to);
        return { ...entry, ...found, item };
      });
      return {
        page: goTo("plan"),
        question: `Change ${nameSome(ready.map(({ item }) => item.label), "items")}?`,
        lines: ready.map(({ item, name, monthly, to }) =>
          [name && name !== item.label ? `${item.label} becomes ${name}` : item.label,
            monthly !== undefined && `${formatMoney(item.amount)} becomes ${formatMoney(monthly)}`,
            to && `moves to ${/^none$/i.test(to) ? "no category" : nameOfTarget(findCategory(to))}`].filter(Boolean).join(", ")),
        steps: ready.map(({ kind, id, item, name, monthly, to }) => () => {
          const label = name ?? item.label;
          const amount = monthly ?? item.amount;
          host.apply(() => {
            const budget = host.budget();
            if (kind === "n") budget.updateIncomeItem(id, label, amount);
            else budget.updateBudgetItem(id, label, amount);
          });
          if (kind === "i" && to) {
            const categoryId = /^none$/i.test(to) ? null : findCategory(to);
            openSection(categoryId);
            host.apply(() => host.budget().moveBudgetItem(id, categoryId));
          } else if (kind === "i") openSection((item as BudgetLineItem).categoryId);
          else setCollapsed(["income"], false);
          return rowOf(id);
        }),
        did: `Changed ${nameSome(ready.map(({ item, name }) => name ?? item.label), "items")}`,
        details: () => ({ leftOverEachMonth: cents(host.budget().getUnbudgetedAmount()) }),
      };
    },

    add_categories({ categories }: ToolInput<"add_categories">): Job {
      const madeRefs: string[] = [];
      const names = new Set(categories.map(({ name }) => name.toLowerCase()));
      for (const { inside } of categories) if (inside && !names.has(inside.toLowerCase())) findCategory(inside);
      return {
        page: goTo("plan"),
        question: `Add ${nameSome(categories.map(({ name }) => name), "categories")}?`,
        lines: categories.map(({ name, inside, saving }) => `${name}${inside ? ` in ${refs.find(inside) ? nameOfTarget(findCategory(inside)) : inside}` : ""}${saving ? ", counts as saving" : ""}`),
        steps: categories.map(({ name, inside, saving }) => () => {
          const parentCategoryId = inside ? findCategory(inside) : null;
          openSection(parentCategoryId);
          const id = added((state) => state.categories.map((category) => category.id), () => {
            host.budget().addCategory(name, { parentCategoryId });
          });
          if (saving !== undefined && saving !== isSavingsCategory(plan(), id)) {
            host.apply(() => host.budget().setCategoryKind(id, saving ? "save" : "spend"));
          }
          madeRefs.push(refs.of("c", id));
          return sectionOf(id);
        }),
        did: `Added ${nameSome(categories.map(({ name }) => name), "categories")}`,
        details: () => ({ refs: madeRefs }),
      };
    },

    change_categories({ changes }: ToolInput<"change_categories">): Job {
      const ready = changes.map((entry) => {
        const id = findCategory(entry.ref);
        const inside = entry.inside === undefined ? undefined : /^none$/i.test(entry.inside) ? null : findCategory(entry.inside);
        if (inside && getSubtreeCategoryIds(plan().categories, id).includes(inside)) throw new Problem("A category can’t go inside itself.");
        return { ...entry, id, inside, before: nameOfTarget(id) };
      });
      return {
        page: goTo("plan"),
        question: `Change ${nameSome(ready.map(({ before }) => before), "categories")}?`,
        lines: ready.map(({ before, name, inside, saving, target }) =>
          [name ? `${before} becomes ${name}` : before, inside === null ? "moves to the top level" : inside && `moves into ${nameOfTarget(inside)}`,
            saving !== undefined && (saving ? "counts as saving" : "counts as spending"), target !== undefined && `target ${target}%`].filter(Boolean).join(", ")),
        steps: ready.map(({ id, name, inside, saving, target }) => () => {
          if (name) host.apply(() => host.budget().renameCategory(id, name));
          if (inside !== undefined) host.apply(() => host.budget().moveCategory(id, inside));
          if (saving !== undefined) host.apply(() => host.budget().setCategoryKind(id, saving ? "save" : "spend"));
          if (target !== undefined) host.apply(() => host.budget().updateCategoryTarget(id, target));
          openSection(inside ?? null);
          return sectionOf(id);
        }),
        did: `Changed ${nameSome(ready.map(({ name, before }) => name ?? before), "categories")}`,
      };
    },

    add_assets({ assets }: ToolInput<"add_assets">): Job {
      const madeRefs: string[] = [];
      return {
        page: goTo("plan"),
        question: `Add ${nameSome(assets.map(({ name }) => name), "things you own")}?`,
        lines: assets.map(({ name, value }) => `${name}, ${formatWholeMoney(value)}`),
        steps: assets.map(({ name, kind, value, yearlyChange }) => () => {
          setCollapsed(["assets"], false);
          const id = added((state) => (state.settings.assets ?? []).map((asset) => asset.id), () =>
            host.budget().setAsset(null, {
              label: name, value, kind: kind ?? (guessAssetKind(name) as AssetKind | null) ?? "other",
              ...(yearlyChange !== undefined && { annualRate: yearlyChange }),
            }));
          madeRefs.push(refs.of("a", id));
          return `[data-asset="${id}"]`;
        }),
        did: `Added ${nameSome(assets.map(({ name }) => name), "things you own")}`,
        details: () => ({ refs: madeRefs, netWorth: cents(getNetWorth(plan())) }),
      };
    },

    change_assets({ changes }: ToolInput<"change_assets">): Job {
      const ready = changes.map((entry) => {
        const found = refs.find(entry.ref);
        const asset = plan().settings.assets?.find(({ id }) => id === found?.id);
        if (!asset) throw new Problem(`${entry.ref} isn’t something they own.`);
        return { ...entry, asset };
      });
      return {
        page: goTo("plan"),
        question: `Change ${nameSome(ready.map(({ asset }) => asset.label), "things you own")}?`,
        lines: ready.map(({ asset, name, value }) =>
          [name && name !== asset.label ? `${asset.label} becomes ${name}` : asset.label, value !== undefined && `${formatWholeMoney(asset.value)} becomes ${formatWholeMoney(value)}`].filter(Boolean).join(", ")),
        steps: ready.map(({ asset: { id, ...asset }, name, kind, value, yearlyChange }) => () => {
          setCollapsed(["assets"], false);
          host.apply(() => host.budget().setAsset(id, {
            ...asset,
            ...(name && { label: name }), ...(kind && { kind }), ...(value !== undefined && { value }),
            ...(yearlyChange !== undefined && { annualRate: yearlyChange }),
          }));
          return `[data-asset="${id}"]`;
        }),
        did: `Changed ${nameSome(ready.map(({ asset, name }) => name ?? asset.label), "things you own")}`,
        details: () => ({ netWorth: cents(getNetWorth(plan())) }),
      };
    },

    add_debts({ debts }: ToolInput<"add_debts">): Job {
      const madeRefs: string[] = [];
      const ready = debts.map((debt) => ({ ...debt, categoryId: debt.monthly === 0 ? null : debt.to ? findCategory(debt.to) : suggestDebtCategory(plan(), debt.name) }));
      return {
        page: goTo("plan"),
        question: `Add ${nameSome(debts.map(({ name }) => name), "debts")}?`,
        lines: ready.map(({ name, owed, interest, monthly }) => `${name}, ${formatWholeMoney(owed)} at ${interest}%, ${formatMoney(monthly)} a month`),
        steps: ready.map(({ name, owed, interest, monthly, categoryId }) => () => {
          setCollapsed(["debts"], false);
          const id = added((state) => state.budgetItems.map((item) => item.id), () =>
            host.budget().setDebt(null, { label: name, amount: monthly, debt: { balance: owed, annualRate: interest }, categoryId }));
          madeRefs.push(refs.of("i", id));
          return `[data-debt="${id}"]`;
        }),
        did: `Added ${nameSome(debts.map(({ name }) => name), "debts")}`,
        details: () => ({ refs: madeRefs, netWorth: cents(getNetWorth(plan())) }),
      };
    },

    change_debts({ changes }: ToolInput<"change_debts">): Job {
      const ready = changes.map((entry) => {
        const item = findItem(refs.find(entry.ref)?.id ?? "");
        if (!item.debt) throw new Problem(`${item.label} isn’t a debt.`);
        return { ...entry, item, debt: item.debt };
      });
      return {
        page: goTo("plan"),
        question: `Change ${nameSome(ready.map(({ item }) => item.label), "debts")}?`,
        lines: ready.map(({ item, debt, name, owed, interest, monthly }) =>
          [name ? `${item.label} becomes ${name}` : item.label, owed !== undefined && `${formatWholeMoney(debt.balance)} becomes ${formatWholeMoney(owed)}`,
            interest !== undefined && `at ${interest}%`, monthly !== undefined && `${formatMoney(monthly)} a month`].filter(Boolean).join(", ")),
        steps: ready.map(({ item, debt, name, owed, interest, monthly }) => () => {
          setCollapsed(["debts"], false);
          const next = { ...debt, balance: owed ?? debt.balance, annualRate: interest ?? debt.annualRate };
          // A fixed amount a month replaces any other way of paying it
          if (monthly !== undefined) delete next.repayment;
          const amount = monthly ?? (next.repayment?.kind === "interest" ? getInterestPlusExtra(next, next.repayment) : item.amount);
          host.apply(() => host.budget().setDebt(item.id, { label: name ?? item.label, amount, debt: next }));
          return `[data-debt="${item.id}"]`;
        }),
        did: `Changed ${nameSome(ready.map(({ item, name }) => name ?? item.label), "debts")}`,
        details: () => ({ netWorth: cents(getNetWorth(plan())) }),
      };
    },

    remove({ refs: said }: ToolInput<"remove">): Job {
      const budget = () => host.budget();
      const purchases: string[] = [];
      const lines: string[] = [];
      const steps: Job["steps"] = [];
      const places: DashboardView[] = [];
      for (const ref of new Set(said)) {
        const found = refs.find(ref);
        if (!found) throw new Problem(`There’s nothing called ${ref}.`);
        const { kind, id } = found;
        if (kind === "t") {
          const purchase = log().transactions.find((transaction) => transaction.id === id);
          if (!purchase) continue;
          purchases.push(id);
          lines.push(`${purchase.label}, ${formatMoney(purchase.amount)} on ${purchase.date}`);
          continue;
        }
        places.push(kind === "s" ? "lab" : "plan");
        if (kind === "n") {
          const item = plan().incomeItems.find((income) => income.id === id);
          if (!item) continue;
          lines.push(`${item.label}, ${formatMoney(item.amount)} a month${item.pay ? ", with its RRSP" : ""}`);
          steps.push(() => host.apply(() => budget().removeIncomeItem(id)));
        } else if (kind === "i") {
          const item = plan().budgetItems.find((line) => line.id === id);
          if (!item) continue;
          if (item.fromPay) throw new Problem(`${item.label} comes straight out of a salary, so it goes when the salary does.`);
          lines.push(item.debt ? `${item.label}, ${formatWholeMoney(item.debt.balance)} owed` : `${item.label}, ${formatMoney(item.amount)} a month`);
          steps.push(() => host.apply(() => budget().removeBudgetItem(id)));
        } else if (kind === "a") {
          const asset = plan().settings.assets?.find((owned) => owned.id === id);
          if (!asset) continue;
          lines.push(`${asset.label}, ${formatWholeMoney(asset.value)}`);
          steps.push(() => host.apply(() => budget().removeAsset(id)));
        } else if (kind === "s") {
          const scenario = plan().scenarios?.find((tried) => tried.id === id);
          if (!scenario) continue;
          lines.push(`${scenario.label}, from Lab`);
          steps.push(() => host.apply(() => budget().removeScenario(id)));
        } else {
          const ids = new Set(getSubtreeCategoryIds(plan().categories, id));
          const inside = plan().budgetItems.filter(({ categoryId }) => categoryId && ids.has(categoryId)).length;
          if (!nameOfTarget(id)) continue;
          lines.push(`${nameOfTarget(id)}${inside > 0 ? `, and the ${plural(inside, "item")} in it` : ""}`);
          steps.push(() => host.apply(() => budget().deleteCategory(id, "delete", "delete-subtree")));
        }
      }
      if (purchases.length > 0) {
        places.push("transactions");
        steps.push(() => host.apply(() =>
          budget().updateSpending(removeTransactions(log(), new Set(purchases)), `Removed ${plural(purchases.length, "purchase")}`)));
      }
      if (lines.length === 0) throw new Problem("Those are gone already.");
      const names = lines.map((line) => line.split(",")[0]);
      return {
        page: goTo(places[0]),
        question: `Remove ${lines.length === 1 ? names[0] : `these ${lines.length}`}?`,
        lines,
        yes: "Remove",
        alwaysAsks: true,
        steps,
        did: `Removed ${nameSome(names, "things")}`,
      };
    },

    sort_purchases({ moves }: ToolInput<"sort_purchases">): Job {
      const { transactions } = log();
      const keysByShop = getShopKeys(log());
      const unknown: string[] = [];
      const chosen = moves.map(({ shops = [], purchases = [], to }) => {
        const target = findTarget(to);
        const keys = new Set(shops.flatMap((shop) => {
          const keysOfShop = keysByShop.get(shop.trim().toLowerCase());
          if (!keysOfShop) unknown.push(shop);
          return [...(keysOfShop ?? [])];
        }));
        const own = purchases.flatMap((ref) => {
          const found = refs.find(ref);
          if (found?.kind !== "t") unknown.push(ref);
          return found?.kind === "t" ? [found.id] : [];
        });
        const first = [...keys].map((key) => transactions.find(({ label }) => merchantKey(label) === key)!.id);
        const count = transactions.filter(({ id, label }) => keys.has(merchantKey(label)) || own.includes(id)).length;
        const dates = transactions.filter(({ id, label }) => keys.has(merchantKey(label)) || own.includes(id)).map(({ date }) => date);
        return { target, name: nameOfTarget(target), first, own, count, dates, shops: shops.length };
      });
      const total = chosen.reduce((sum, { count }) => sum + count, 0);
      if (total === 0) throw new Problem(`I couldn’t find ${unknown.slice(0, 5).join(", ")}. Use the names that find_purchases gives.`);
      const latest = chosen.flatMap(({ dates }) => dates).sort().at(-1)!;
      const destination = chosen.length === 1 ? chosen[0].name : `${chosen.length} places`;
      const single = chosen.flatMap(({ target, first, own }) => [
        ...first.map((id) => ({ id, target, scope: "merchant" as const })), ...own.map((id) => ({ id, target, scope: "one" as const })),
      ]);
      const size = Math.ceil(single.length / 24);
      const batches = Array.from({ length: Math.ceil(single.length / size) }, (_, index) => single.slice(index * size, (index + 1) * size));
      return {
        page: () => openTransactions(latest.slice(0, 7)),
        question: `Sort ${plural(total, "purchase")} into ${destination}?`,
        lines: chosen.map(({ name, count, shops, own }) => `${plural(count, "purchase")}${shops > 0 && own.length === 0 ? ` from ${plural(shops, "shop")}` : ""} to ${name}`),
        steps: batches.map((batch) => () => {
          host.apply(() => {
            const next = batch.reduce((before, { id, target, scope }) => sortTransaction(before, plan(), id, target, scope), log());
            host.budget().updateSpending(next, `Sorted ${plural(total, "purchase")}`);
          });
          return `[data-transaction="${batch.at(-1)!.id}"]`;
        }),
        did: `Sorted ${plural(total, "purchase")} into ${destination}`,
        details: () => {
          const resolve = createResolver(plan(), log());
          return {
            stillWaiting: log().transactions.filter(({ target }) => resolve(target) === null).length,
            ...(unknown.length > 0 && { notFound: unknown }),
          };
        },
      };
    },

    describe_shops({ shops }: ToolInput<"describe_shops">): Job {
      const keysByShop = getShopKeys(log());
      const unknown = shops.filter(({ shop }) => !keysByShop.has(shop.trim().toLowerCase())).map(({ shop }) => shop);
      const known = shops.filter(({ shop }) => keysByShop.has(shop.trim().toLowerCase()));
      if (known.length === 0) throw new Problem("None of those are shops here. Use the names that list_shops gives.");
      const size = Math.ceil(known.length / 6);
      const batches = Array.from({ length: Math.ceil(known.length / size) }, (_, index) => known.slice(index * size, (index + 1) * size));
      return {
        page: goTo("explore"),
        question: `Describe ${plural(known.length, "shop")} for Explore?`,
        lines: known.slice(0, 8).map(({ name, kind }) => `${name}: ${kind.join(" › ")}`).concat(known.length > 8 ? [`and ${known.length - 8} more`] : []),
        steps: batches.map((batch) => () => {
          const entries: [string, ShopTags][] = batch.flatMap(({ shop, name, kind, need, unsure = false }) =>
            [...keysByShop.get(shop.trim().toLowerCase())!].map((key): [string, ShopTags] => [key, { name, path: kind, tags: need ? { need } : {}, unsure }]));
          const next = {
            angles: batch.some(({ need }) => need) ? [{ id: "need", label: "Need or want" }] : [],
            shops: Object.fromEntries(entries), own: {},
          };
          host.apply(() => host.budget().updateSpending({ ...log(), tags: retag(log().tags, next) }, `Described ${plural(known.length, "shop")}`));
        }),
        did: `Described ${plural(known.length, "shop")}`,
        details: () => ({ left: listShops(plan(), log(), true).shops.length, ...(unknown.length > 0 && { notFound: unknown }) }),
      };
    },
  } satisfies Partial<{ [Name in ToolName]: (input: ToolInput<Name>) => Job }>;

  async function carryOut(job: Job): Promise<ToolResult> {
    const { steps, did, details } = job;
    if (host.isManual() || job.alwaysAsks) {
      const isAllowed = await host.ask({ title: job.question, lines: job.lines, yes: job.yes ?? "Yes" });
      if (!isAllowed) return { did: "Left it as it was", cancelled: true };
    }
    if (job.page) await visit(job.page);
    const pace = paceOf(steps.length);
    for (const step of steps) {
      // What has been done stays, and one Undo takes it back
      if (host.isStopped()) return { did: "Stopped partway", problem: "The person stopped it before everything was done." };
      pointAt(step() ?? null);
      await host.wait(pace);
    }
    return { did, ...details?.() };
  }

  async function visit(open: () => void): Promise<void> {
    const before = window.location.search;
    host.apply(open);
    if (window.location.search !== before) await host.wait(PAGE_CHANGE_MS);
  }

  // -------------------------------------------------------------------------
  // Looking and trying things
  // -------------------------------------------------------------------------

  async function tryInLab(input: ToolInput<"try_in_lab">): Promise<ToolResult> {
    if (!hasPlanData(plan())) throw new Problem("Lab needs some income and spending first. Offer to add those.");
    const { name, kind, amount, loan, monthlyCosts, monthlySavings, keep = false } = input;
    if (amount === 0) throw new Problem("That needs a price or an amount.");
    const thisMonth = toMonthKey(new Date());
    const startMonth = input.month && input.month > thisMonth ? input.month : addMonths(thisMonth, 1);
    const income = getTotalIncome(plan());
    const rent = plan().budgetItems.find(({ label, categoryId }) => /\b(rent|mortgage)\b/i.test(label) && !isSavingsCategory(plan(), categoryId))?.amount ?? 0;
    const template: ScenarioTemplate = kind === "car" || kind === "home" || kind === "purchase" ? kind : "monthly";
    const taken = (plan().scenarios ?? []).map(tintOf);
    const blank = { ...createBlankScenario(template, { id: createId(), startMonth, income, rent }), label: name, tint: avoidTints(getStartTint(2), taken) };
    let scenario: Scenario;
    if (blank.kind === "cash") {
      scenario = { ...blank, amount, repeats: kind === "one-off" ? "once" : "monthly" };
    } else {
      const price = Math.abs(amount);
      const usual = blank.loan;
      const asked = loan ?? (kind === "home" ? { down: price * 0.2, months: usual!.months, interest: undefined } : undefined);
      scenario = {
        ...blank,
        price,
        loan: asked && { downPayment: Math.min(price, asked.down), annualRate: asked.interest ?? usual?.annualRate ?? 10, months: asked.months },
        ...(monthlyCosts !== undefined && { monthlyCosts }),
        ...(monthlySavings !== undefined && { monthlySavings }),
      };
      if (!scenario.loan) delete scenario.loan;
    }

    await visit(goTo("lab"));
    // Lab asks its questions one by one, except about money that comes or goes just once
    if (kind === "one-off" || scenario.kind === "cash" && scenario.amount > 0) {
      host.apply(() => host.budget().saveScenario(scenario));
      pointAt(`[data-scenario-card="${scenario.id}"]`);
      await host.wait(400);
    } else await playInLab({ template, scenario, keep });

    const left = getMonthlyContribution(plan()).unplanned;
    const basis = getProjection(getLabBasis(plan(), thisMonth), 120);
    const result = simulate({ ...basis, scenarios: [scenario] });
    const facts: string[] = [];
    if (scenario.kind !== "cash") {
      const cost = getCost(scenario);
      const months = getMonthsToSave(buyNow(scenario).price, left);
      if (scenario.loan) {
        facts.push(`about ${formatWholeMoney(summarizeLoan(scenario, scenario.loan).payment)} a month for ${plural(scenario.loan.months, "month")}`);
        facts.push(`${formatWholeMoney(cost.interest)} more than paying outright`);
      }
      if (months && scenario.kind === "purchase") facts.push(`${plural(months, "month")} of what’s left over buys it outright`);
    } else facts.push(`${formatWholeMoney(Math.abs(scenario.amount))} ${scenario.amount < 0 ? "less" : "more"}${scenario.repeats === "monthly" ? " each month" : ""}`);
    return {
      did: `Tried ${name} in Lab`,
      summary: `${name}: ${facts.join(", ")}.`,
      facts: {
        startsIn: monthName(scenario.startMonth),
        ...(scenario.kind !== "cash" && {
          price: scenario.price,
          totalCost: cents(getCost(scenario).total),
          interestInAll: cents(getCost(scenario).interest),
          ...(scenario.loan && { ...scenario.loan, monthlyPayment: cents(summarizeLoan(scenario, scenario.loan).payment) }),
          monthsOfLeftOverToBuyOutright: getMonthsToSave(scenario.price, left),
        }),
        leftOverEachMonthNow: cents(left),
        leftOverEachMonthThen: cents(left + result.monthlyChange),
        netWorthIn10Years: { without: cents(result.baseline[120]), with: cents(result.values[120]) },
        runsOutOfMoney: result.shortfall && { month: monthName(addMonths(thisMonth, result.shortfall.month)), by: cents(result.shortfall.amount) },
      },
      savedInLab: keep || Boolean(plan().scenarios?.some(({ id }) => id === scenario.id)),
    };
  }

  async function carryOutTool(name: ToolName, input: unknown): Promise<ToolResult> {
    if (name in jobs) return carryOut((jobs[name as keyof typeof jobs] as (input: never) => Job)(input as never));
    switch (name) {
      case "open_page": {
        const { page, month } = input as ToolInput<"open_page">;
        await visit(page === "transactions" ? () => openTransactions(month) : goTo(page));
        return { did: `Opened ${VIEW_NAMES[page]}` };
      }
      case "find_purchases": {
        const query = input as ToolInput<"find_purchases">;
        const found = findPurchases(plan(), log(), query, refs);
        if ("problem" in found) throw new Problem(found.problem);
        return { did: `Looked through ${plural(log().transactions.length, "purchase")}`, ...summarizePurchases(plan(), log(), found, query, refs) };
      }
      case "list_shops": {
        const { without = true, show = 40 } = input as ToolInput<"list_shops">;
        const { shops, kinds } = listShops(plan(), log(), without);
        return { did: `Looked at ${plural(shops.length, "shop")}`, shops: shops.slice(0, show), kindsInUse: kinds, more: Math.max(0, shops.length - show) };
      }
      case "explore": {
        const { kind = [], look } = input as ToolInput<"explore">;
        if (log().transactions.length === 0) throw new Problem("There are no purchases to explore yet. They come from a bank file or Lunch Money.");
        await visit(goTo("explore"));
        await showInExplore({ kind, look: look === "streams" ? "flow" : look });
        return { did: `Opened ${kind.at(-1) ?? "everything"} in Explore` };
      }
      case "try_in_lab":
        return tryInLab(input as ToolInput<"try_in_lab">);
      case "look_ahead": {
        const { years } = input as ToolInput<"look_ahead">;
        await visit(goTo("future"));
        const months = Math.round(Math.max(...years) * 12);
        const values = projectNetWorth({ ...getNetWorthOutlook(plan(), months).netWorth, months });
        return {
          did: `Looked ${plural(Math.round(Math.max(...years)), "year")} ahead`,
          netWorthNow: cents(getNetWorth(plan())),
          points: years.map((year) => ({ years: year, netWorth: cents(values[Math.round(year * 12)]) })),
        };
      }
      case "undo": {
        const { canUndo, undo } = host.budget();
        if (!canUndo) return { did: "Nothing to undo", problem: "There’s nothing to undo." };
        host.apply(undo);
        return { did: "Undid the last change" };
      }
      default:
        throw new Problem("I can’t do that here.");
    }
  }

  return {
    async run(name: ToolName, input: unknown): Promise<ToolResult> {
      if (host.isStopped()) return { did: "Stopped", problem: "The person stopped it." };
      try {
        return await carryOutTool(name, input);
      } catch (error) {
        if (error instanceof Problem) return { did: "That didn’t work", problem: error.message };
        console.error("Assistant:", error);
        return { did: "That didn’t work", problem: "Something went wrong on the page." };
      }
    },
    describeScreen: () => describeScreen(plan(), log(), refs, VIEW_NAMES[host.page()], localToday()),
  };
}

export type Driver = ReturnType<typeof createDriver>;
