import type { AssetKind, BudgetLineItem, BudgetPlan, IncomeItem, StockGrant, Vesting } from "@/types/budget";
import { calculate } from "@/lib/assistant/calculate";
import { readPart, sumBank, type AttachedFile } from "@/lib/assistant/files";
import { describeListing, readEntry, toDetails, type PastBooks } from "@/lib/assistant/past";
import { describeDay } from "@/lib/assistant/rewound";
import { flyTo, playInLab, pointAt, readRewound, rewindTo, setBoard, showAhead, showInExplore } from "@/lib/assistant/stage";
import { BooksProblem, type Books, type Change as PurchaseChange } from "@/lib/assistant/books";
import { createLocalBooks } from "@/lib/assistant/local-books";
import { describePlan, describeScreen, Refs, toBookQuery, toBriefMoves, withRefs, type Answer } from "@/lib/assistant/look";
import type { ToolInput, ToolName, ToolResult } from "@/lib/assistant/tools";
import { getNetWorth, getNetWorthOutlook, guessAssetKind } from "@/lib/assets";
import { localToday, type BankRow } from "@/lib/bank-csv";
import type { BudgetContextType } from "@/lib/budget-context";
import { createId, getCategoryPath, getSubtreeCategoryIds, hasPlanData, isSavingsCategory } from "@/lib/budget-plan";
import { getOwnAccounts } from "@/lib/transfers";
import { describeRange, getScope, isInRange, rangeBetween, readRange } from "@/lib/date-range";
import { formatDay } from "@/lib/days";
import { setCollapsed } from "@/lib/collapsed-sections";
import { getInterestPlusExtra, suggestDebtCategory } from "@/lib/debt";
import {
  addMonths,
  buyNow,
  getBreakdown,
  getCost,
  getMonthsToSave,
  isPurchase,
  monthName,
  simulate,
  summarizeLoan,
  toMonthKey,
} from "@/lib/lab";
import { toScenario } from "@/lib/lab-request";
import { getLabBasis, getProjection } from "@/lib/lab-share";
import type { PastListing } from "@/backend/past";
import { PastProblem } from "@/lib/past-problem";
import { getMonthlyContribution, projectNetWorth } from "@/lib/projection";
import { addRows, CATEGORY_SEPARATOR, findTwins, isTransferTarget, NOT_SPENDING, removeTransactions, TRANSFER, transferWith } from "@/lib/spending";
import { describeGrant, describeNext, toVesting, type StockAsk } from "@/lib/stock";
import { cleanTicker, findStockPrice } from "@/lib/stock-price";
import { openFlow, openOverview, readRangeFor, setDashboardView, setListShape, type DashboardView } from "@/lib/url-state";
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
  /** All the purchases, when there can be more of them than the page has. */
  books?: Books;
  /** What happened before, which only an account keeps. */
  past?: PastBooks;
  /** What the person attached to this conversation. */
  files?: () => AttachedFile[];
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
  /** Where the O goes before anything changes. */
  first?: () => string | null;
  /** Something to read before the page opens, so it's only read once. */
  prepare?: () => Promise<void>;
  /** All of it at once, somewhere else. The steps then only point at what came of it. */
  commit?: () => Promise<void>;
  /** One at a time, so they can be watched. Each says what to point at. */
  steps: (() => string | null | void)[];
  did: string;
  details?: () => Record<string, unknown>;
}

class Problem extends Error {}

interface NewItem { name: string; amount: number; every?: keyof typeof MONTHLY; to: string }
interface ItemChange { ref: string; name?: string; amount?: number; every?: keyof typeof MONTHLY; to?: string }
interface NewCategory { name: string; inside?: string; saving?: boolean; target?: number }
interface CategoryChange { ref: string; name?: string; inside?: string; saving?: boolean; target?: number }
interface NewAsset { name: string; kind?: AssetKind; value: number; yearlyChange?: number }
interface AssetChange { ref: string; name?: string; kind?: AssetKind; value?: number; yearlyChange?: number }
interface StockChange { ref?: string; name?: string; stock?: StockAsk & { start?: string; private?: boolean }; to?: string }
interface NewDebt { name: string; owed: number; interest: number; monthly: number; to?: string }
interface DebtChange { ref: string; name?: string; owed?: number; interest?: number; monthly?: number }

/** Quick, but still something you can follow. The O goes to the first one; a long list just flashes by. */
const paceOf = (count: number) => Math.min(170, 1_500 / Math.max(1, count));
const PAGE_CHANGE_MS = 320;
const cents = (value: number) => Math.round(value * 100) / 100;
const MONTHLY = { week: 52 / 12, "two weeks": 26 / 12, month: 1, year: 1 / 12 };
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
/** "Rent", or "3 items". */
const nameSome = (names: string[], many: string) => (names.length === 1 ? names[0] : `${names.length} ${many}`);
const rowOf = (id: string) => `[data-row-id="${id}"]`;
const NET_WORTH = '[data-figure="Net worth"]';
const REWIND_DAY = "[data-rewind-day]";
const sectionOf = (id: string) => `#category-${id}`;

/** A category can only go inside one that's there. */
function parentsFirst(categories: NewCategory[]): NewCategory[] {
  const rest = [...categories];
  const ordered: NewCategory[] = [];
  while (rest.length > 0) {
    const waiting = new Set(rest.map(({ name }) => name.trim().toLowerCase()));
    const next = rest.findIndex(({ name, inside }) => !inside || !waiting.has(inside.trim().toLowerCase()) || inside.trim().toLowerCase() === name.trim().toLowerCase());
    // Two inside each other: as they come
    ordered.push(...rest.splice(Math.max(0, next), 1));
  }
  return ordered;
}

const VIEW_NAMES: Record<DashboardView, string> = {
  overview: "Overview", plan: "Plan", flow: "Flow", future: "Future", lab: "Lab", settings: "Settings", rewind: "Rewind",
};

export function createDriver(host: Host) {
  const refs = new Refs();
  const books = host.books ?? createLocalBooks(host.budget);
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

  /** The salary that stock comes with: the one a grant is on, the one named, or the only one. */
  function findSalary(ref?: string, said?: string): IncomeItem {
    const salaries = plan().incomeItems.filter(({ pay }) => pay);
    const grantId = ref && refs.find(ref)?.id;
    const wanted = said?.trim().toLowerCase();
    const found = grantId
      ? salaries.find(({ pay }) => pay?.grants?.some(({ id }) => id === grantId))
      : wanted
        ? salaries.find(({ id, label }) => id === refs.find(wanted)?.id || label.toLowerCase() === wanted)
        : salaries.length === 1 ? salaries[0] : undefined;
    if (found) return found;
    if (grantId) throw new Problem("That stock isn’t in the plan any more.");
    throw new Problem(salaries.length === 0
      ? "Stock goes with a salary before tax, and the plan has none yet. The person can add theirs with “Salary before tax” next to Income on Plan."
      : `Say which salary it comes with (in): ${salaries.map(({ label }) => label).join(", ")}.`);
  }

  /** Categories that the same request adds, by name. They can be used before they're there. */
  let coming = new Set<string>();
  const isNone = (said: string) => /^none$/i.test(said.trim());
  /** Its name, once it's certain that there is or will be such a category. */
  const checkCategory = (said: string): string =>
    isNone(said) ? "no category" : !refs.find(said) && coming.has(said.trim().toLowerCase()) ? said.trim() : nameOfTarget(findCategory(said));
  const findPlace = (said: string): string | null => (isNone(said) ? null : findCategory(said));
  const placeSelector = (said: string | undefined): string | null => {
    if (!said || isNone(said) || (!refs.find(said) && coming.has(said.trim().toLowerCase()))) return null;
    return sectionOf(findCategory(said));
  };

  function findTarget(said: string, account?: string): string {
    if (/^not spending$/i.test(said.trim())) return NOT_SPENDING;
    if (/^transfers?$/i.test(said.trim())) {
      const id = account && (refs.find(account)?.id ?? getOwnAccounts(plan()).find(({ name }) => name.toLowerCase() === account.trim().toLowerCase())?.id);
      // An account that isn't there is only a detail: it's a transfer all the same
      return id && getOwnAccounts(plan()).some((own) => own.id === id) ? transferWith(id) : TRANSFER;
    }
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
    target === NOT_SPENDING ? "Not spending" : isTransferTarget(target) ? "Transfers"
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
    addItems(items: NewItem[]): Job {
      const madeRefs: string[] = [];
      const ready = items.map(({ name, amount, every = "month", to }) => ({
        name, monthly: cents(amount * MONTHLY[every]), isIncome: /^income$/i.test(to.trim()), to,
      }));
      for (const { isIncome, to } of ready) if (!isIncome) checkCategory(to);
      return {
        page: goTo("plan"),
        first: () => (ready[0].isIncome ? "#category-income" : placeSelector(ready[0].to)),
        question: `Add ${nameSome(ready.map(({ name }) => name), "items")} to your plan?`,
        lines: ready.map(({ name, monthly, to, isIncome }) => `${name}, ${formatMoney(monthly)} a month, in ${isIncome ? "Income" : checkCategory(to)}`),
        steps: ready.map(({ name, monthly, isIncome, to }) => () => {
          if (isIncome) {
            setCollapsed(["income"], false);
            const id = added((state) => state.incomeItems.map((item) => item.id), () => host.budget().addIncomeItem(name, monthly));
            madeRefs.push(refs.of("n", id));
            return rowOf(id);
          }
          const categoryId = findPlace(to);
          openSection(categoryId);
          const id = added((state) => state.budgetItems.map((item) => item.id), () => host.budget().addBudgetItem(categoryId, name, monthly));
          madeRefs.push(refs.of("i", id));
          return rowOf(id);
        }),
        did: `Added ${nameSome(ready.map(({ name }) => name), "items")}`,
        details: () => ({ refs: madeRefs, leftOverEachMonth: cents(host.budget().getUnbudgetedAmount()) }),
      };
    },

    changeItems(changes: ItemChange[]): Job {
      const ready = changes.map(({ amount, every = "month", ...entry }) => {
        const monthly = amount === undefined ? undefined : cents(amount * MONTHLY[every]);
        const found = refs.find(entry.ref);
        if (found?.kind !== "n" && found?.kind !== "i") throw new Problem(`${entry.ref} isn’t an item in the plan.`);
        if (found.kind === "n") {
          const item = plan().incomeItems.find(({ id }) => id === found.id);
          if (!item) throw new Problem("That income isn’t in the plan any more.");
          if (item.pay) throw new Problem(`${item.label} is worked out from a salary before tax. The person has to change it by tapping it on Plan.`);
          return { ...entry, monthly, ...found, item };
        }
        const item = findItem(found.id);
        if (item.fromPay) throw new Problem(`${item.label} comes straight out of a salary. The person has to change the salary itself, by tapping it on Plan.`);
        if (item.debt && monthly !== undefined) throw new Problem(`${item.label} pays off a debt: give a payment instead of an amount.`);
        if (entry.to) checkCategory(entry.to);
        return { ...entry, monthly, ...found, item };
      });
      return {
        page: goTo("plan"),
        first: () => rowOf(ready[0].id),
        question: `Change ${nameSome(ready.map(({ item }) => item.label), "items")}?`,
        lines: ready.map(({ item, name, monthly, to }) =>
          [name && name !== item.label ? `${item.label} becomes ${name}` : item.label,
            monthly !== undefined && `${formatMoney(item.amount)} becomes ${formatMoney(monthly)}`,
            to && `moves to ${checkCategory(to)}`].filter(Boolean).join(", ")),
        steps: ready.map(({ kind, id, item, name, monthly, to }) => () => {
          const label = name ?? item.label;
          const amount = monthly ?? item.amount;
          host.apply(() => {
            const budget = host.budget();
            if (kind === "n") budget.updateIncomeItem(id, label, amount);
            else budget.updateBudgetItem(id, label, amount);
          });
          if (kind === "i" && to) {
            const categoryId = findPlace(to);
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

    addCategories(categories: NewCategory[]): Job {
      const madeRefs: string[] = [];
      for (const { inside } of categories) if (inside) checkCategory(inside);
      return {
        page: goTo("plan"),
        question: `Add ${nameSome(categories.map(({ name }) => name), "categories")}?`,
        lines: categories.map(({ name, inside, saving }) => `${name}${inside && !isNone(inside) ? ` in ${checkCategory(inside)}` : ""}${saving ? ", counts as saving" : ""}`),
        steps: parentsFirst(categories).map(({ name, inside, saving, target }) => () => {
          const parentCategoryId = inside ? findPlace(inside) : null;
          openSection(parentCategoryId);
          const id = added((state) => state.categories.map((category) => category.id), () => {
            host.budget().addCategory(name, { parentCategoryId });
          });
          if (saving !== undefined && saving !== isSavingsCategory(plan(), id)) {
            host.apply(() => host.budget().setCategoryKind(id, saving ? "save" : "spend"));
          }
          if (target !== undefined) host.apply(() => host.budget().updateCategoryTarget(id, target));
          madeRefs.push(refs.of("c", id));
          return sectionOf(id);
        }),
        did: `Added ${nameSome(categories.map(({ name }) => name), "categories")}`,
        details: () => ({ refs: madeRefs }),
      };
    },

    changeCategories(changes: CategoryChange[]): Job {
      const ready = changes.map((entry) => {
        const id = findCategory(entry.ref);
        if (entry.inside) checkCategory(entry.inside);
        const inside = entry.inside && !coming.has(entry.inside.trim().toLowerCase()) ? findPlace(entry.inside) : null;
        if (inside && getSubtreeCategoryIds(plan().categories, id).includes(inside)) throw new Problem("A category can’t go inside itself.");
        return { ...entry, id, before: nameOfTarget(id) };
      });
      return {
        page: goTo("plan"),
        first: () => sectionOf(ready[0].id),
        question: `Change ${nameSome(ready.map(({ before }) => before), "categories")}?`,
        lines: ready.map(({ before, name, inside, saving, target }) =>
          [name ? `${before} becomes ${name}` : before, inside && (isNone(inside) ? "moves to the top level" : `moves into ${checkCategory(inside)}`),
            saving !== undefined && (saving ? "counts as saving" : "counts as spending"), target !== undefined && `target ${target}%`].filter(Boolean).join(", ")),
        steps: ready.map(({ id, name, inside, saving, target }) => () => {
          if (name) host.apply(() => host.budget().renameCategory(id, name));
          const parentId = inside ? findPlace(inside) : null;
          if (inside) host.apply(() => host.budget().moveCategory(id, parentId));
          if (saving !== undefined) host.apply(() => host.budget().setCategoryKind(id, saving ? "save" : "spend"));
          if (target !== undefined) host.apply(() => host.budget().updateCategoryTarget(id, target));
          openSection(parentId);
          return sectionOf(id);
        }),
        did: `Changed ${nameSome(ready.map(({ name, before }) => name ?? before), "categories")}`,
      };
    },

    addAssets(assets: NewAsset[]): Job {
      const madeRefs: string[] = [];
      return {
        page: goTo("plan"),
        first: () => "#category-assets",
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

    changeAssets(changes: AssetChange[]): Job {
      const ready = changes.map((entry) => {
        const found = refs.find(entry.ref);
        const asset = plan().settings.assets?.find(({ id }) => id === found?.id);
        if (!asset) throw new Problem(`${entry.ref} isn’t something they own.`);
        return { ...entry, asset };
      });
      return {
        page: goTo("plan"),
        first: () => `[data-asset="${ready[0].asset.id}"]`,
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

    addDebts(debts: NewDebt[]): Job {
      const madeRefs: string[] = [];
      for (const { to } of debts) if (to) checkCategory(to);
      return {
        page: goTo("plan"),
        first: () => "#category-debts",
        question: `Add ${nameSome(debts.map(({ name }) => name), "debts")}?`,
        lines: debts.map(({ name, owed, interest, monthly }) => `${name}, ${formatWholeMoney(owed)} at ${interest}%, ${formatMoney(monthly)} a month`),
        steps: debts.map(({ name, owed, interest, monthly, to }) => () => {
          setCollapsed(["debts"], false);
          const categoryId = monthly === 0 ? null : to ? findPlace(to) : suggestDebtCategory(plan(), name);
          const id = added((state) => state.budgetItems.map((item) => item.id), () =>
            host.budget().setDebt(null, { label: name, amount: monthly, debt: { balance: owed, annualRate: interest }, categoryId }));
          madeRefs.push(refs.of("i", id));
          return `[data-debt="${id}"]`;
        }),
        did: `Added ${nameSome(debts.map(({ name }) => name), "debts")}`,
        details: () => ({ refs: madeRefs, netWorth: cents(getNetWorth(plan())) }),
      };
    },

    changeDebts(changes: DebtChange[]): Job {
      const ready = changes.map((entry) => {
        const item = findItem(refs.find(entry.ref)?.id ?? "");
        if (!item.debt) throw new Problem(`${item.label} isn’t a debt.`);
        return { ...entry, item, debt: item.debt };
      });
      return {
        page: goTo("plan"),
        first: () => `[data-debt="${ready[0].item.id}"]`,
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

    /** Adds what has no ref, and changes the rest. */
    setStock(changes: StockChange[]): Job {
      const madeRefs: string[] = [];
      const ready = changes.map(({ ref, name, stock = {}, to }) => {
        const income = findSalary(ref, to);
        const pay = income.pay!;
        const before = pay.grants?.find(({ id }) => id === refs.find(ref ?? "")?.id);
        const { start, private: isPrivate = before?.isPrivate ?? false, ...said } = stock;
        const kept: Omit<StockGrant, keyof Vesting> = before ?? { id: createId(), name: name ?? "Company stock", start: toMonthKey(new Date()) };
        const grant: StockGrant = {
          ...kept,
          // A change of only the length or the rhythm leaves the cliff alone
          ...toVesting(before ? { ...said, cliff: said.cliff ?? before.cliff } : said, before),
          ...(name && { name }),
          ...(start && { start }),
          isPrivate: isPrivate || undefined,
        };
        if (grant.shares <= 0) throw new Problem(`${grant.name} needs a number of shares. Ask the person.`);
        if (grant.price <= 0 && !isPrivate) throw new Problem(`${grant.name} needs what one share is worth today: there’s no price to look up. Ask the person.`);
        return { incomeId: income.id, before, grant };
      });
      return {
        page: goTo("plan"),
        first: () => rowOf(ready[0].incomeId),
        question: `${ready.every(({ before }) => before) ? "Change" : "Add"} ${nameSome(ready.map(({ grant }) => `${grant.name} stock`), "stock grants")}?`,
        lines: ready.map(({ grant }) => `${grant.name}, ${describeGrant(grant)}, from ${monthName(grant.start)}`),
        steps: ready.map(({ incomeId, before, grant }) => () => {
          const income = plan().incomeItems.find(({ id }) => id === incomeId);
          if (!income?.pay) return;
          const grants = income.pay.grants ?? [];
          const { label, pay } = income;
          host.apply(() => host.budget().setSalary(incomeId, label, {
            ...pay,
            grants: before ? grants.map((one) => (one.id === grant.id ? grant : one)) : [...grants, grant],
          }));
          madeRefs.push(refs.of("g", grant.id));
          return rowOf(incomeId);
        }),
        did: `${ready.every(({ before }) => before) ? "Changed" : "Added"} ${nameSome(ready.map(({ grant }) => `${grant.name} stock`), "stock grants")}`,
        details: () => ({
          refs: madeRefs,
          stock: ready.flatMap(({ incomeId, grant }) => {
            const pay = plan().incomeItems.find(({ id }) => id === incomeId)?.pay;
            return pay ? [`${grant.name}: ${describeNext(pay, grant, toMonthKey(new Date()))}`] : [];
          }),
        }),
      };
    },

    remove(said: string[]): Job {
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
        if (kind === "g") {
          const income = findSalary(ref);
          const grant = income.pay?.grants?.find((one) => one.id === id);
          if (!grant) continue;
          lines.push(`${grant.name}, ${describeGrant(grant)}`);
          steps.push(() => {
            const now = plan().incomeItems.find((item) => item.id === income.id);
            if (!now?.pay) return;
            const { grants = [], ...pay } = now.pay;
            const rest = grants.filter((one) => one.id !== id);
            host.apply(() => budget().setSalary(now.id, now.label, { ...pay, ...(rest.length > 0 && { grants: rest }) }));
          });
          continue;
        }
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
        places.push("overview");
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
  };

  async function organize({ groups = [], names = [], links = [], linkTransfers = false }: ToolInput<"organize_purchases">): Promise<Job> {
    const unknown: string[] = [];
    const purchasesOf = (said: string[]) => said.flatMap((ref) => {
      const found = refs.find(ref);
      if (found?.kind !== "t") unknown.push(ref);
      return found?.kind === "t" ? [found.id] : [];
    });
    /** By name, with what was said for whichever isn't there. */
    const saidAs = new Map<string, string>();
    const shopOf = (said: string) => {
      const found = refs.find(said);
      const shop = found?.kind === "h" ? found.id : said.trim().toLowerCase();
      saidAs.set(shop, said);
      return shop;
    };
    const change: PurchaseChange = {
      groups: groups.map(({ shops = [], purchases = [], to, account, kind, need, unsure = false, everything }) => ({
        shops: shops.map(shopOf), purchases: purchasesOf(purchases), kind, need, unsure, everything, target: to ? findTarget(to, account) : undefined,
      })),
      links: links.map(purchasesOf).filter(({ length }) => length > 1),
      linkTransfers,
      names: names.map(({ shop, name }) => ({ shop: shopOf(shop), name })),
    };
    const found = await books.prepare(change);
    unknown.push(...found.missing.map((shop) => saidAs.get(shop) ?? shop));
    const ready = found.groups.map((group, index) => ({ ...group, ...change.groups[index], shops: group.shops, purchases: group.purchases }));
    const { moves, tidied, described, month, kept } = found;
    const sorting = ready.filter(({ target }) => target !== undefined);
    const sorted = sorting.reduce((sum, { purchases }) => sum + purchases, 0);
    const isAnything = ready.some(({ shops, purchases, target, kind, need }) => (shops > 0 || purchases > 0) && (target || kind || need)) || tidied > 0 || moves.count > 0;
    if (!isAnything) {
      if (linkTransfers) throw new Problem("No two sides fit each other without a doubt, so there’s nothing to link.");
      throw new Problem(unknown.length > 0
        ? `There’s nothing called ${unknown.slice(0, 5).join(", ")}. Use references like h1 from query_purchases with group shop.`
        : "Give each group its shops, and where they go (to) or what they are (kind).");
    }

    const did = [
      sorted > 0 && `Sorted ${plural(sorted, "purchase")}${sorting.length === 1 ? ` into ${nameOfTarget(sorting[0].target!)}` : ` into ${sorting.length} places`}`,
      described > 0 && `${sorted > 0 ? "described" : "Described"} ${plural(described, "shop")}`,
      moves.count > 0 && `${sorted + described > 0 ? "linked" : "Linked"} ${plural(moves.count, "transfer")}`,
      sorted + described + moves.count === 0 && `Tidied ${plural(tidied, "name")}`,
    ].filter(Boolean).join(" and ");
    const tidyNames = new Map(change.names.map(({ shop, name }) => [shop, name]));
    const isOnList = sorted + moves.count > 0 && month !== undefined;
    const point = (id: string | undefined) => () => (id && isOnList ? `[data-transaction="${id}"]` : null);
    let left: Awaited<ReturnType<Books["carryOut"]>> | undefined;
    return {
      prepare: () => books.openMonth(isOnList ? month : getScope(readRangeFor("flow"))),
      page: isOnList ? () => openOverview(month) : () => openFlow("actual"),
      question: `${did.replace(/^Sorted/, "Sort").replace(/^Described/, "Describe").replace(/^Tidied/, "Tidy").replace(/^Linked/, "Link").replace(" and linked", " and link").replace(" and described", " and describe")}?`,
      lines: [
        ...ready.map((group, index) => [
          `${plural(group.purchases, "purchase")}${group.shops > 0 ? ` from ${group.shops === 1 ? tidyNames.get(change.groups[index].shops[0]) ?? group.shop : `${group.shops} shops`}` : ""}`,
          group.target && `to ${nameOfTarget(group.target)}`, group.kind?.join(CATEGORY_SEPARATOR), group.need,
        ].filter(Boolean).join(", ")),
        ...moves.examples.map((sides) =>
          `${formatMoney(Math.abs(sides[0]?.amount ?? 0))}: ${sides.map(({ label, date }) => `${label.trim()}, ${date}`).join(" with ")}`),
        ...(moves.count > moves.examples.length ? [`and ${plural(moves.count - moves.examples.length, "more transfer")}`] : []),
        ...(tidied > 0 ? [`${plural(tidied, "name")} tidied up`] : []),
      ],
      commit: async () => {
        left = await books.carryOut(change, did);
      },
      steps: [...ready.map(({ sample }) => point(sample)), ...(moves.count > 0 ? [point(moves.sample)] : [])],
      did,
      details: () => ({
        purchasesStillWaiting: left?.purchases, shopsStillWaiting: left?.shops, shopsWithoutAKind: left?.withoutKind,
        ...(kept > 0 && { leftWhereSomebodyPutThem: kept }),
        ...(unknown.length > 0 && { notFound: unknown.slice(0, 20) }),
      }),
    };
  }

  /** Everything in one go, whatever it touches, with one question and one Undo. */
  /** New stock without a price gets its ticker's, where there's a source for it. */
  async function withPrices({ changes }: ToolInput<"change_plan">): Promise<ToolInput<"change_plan">> {
    return {
      changes: await Promise.all(changes.map(async (change) => {
        const { what, name = "", stock } = change;
        if (change.do !== "add" || what !== "stock" || !stock || stock.price || stock.private || !cleanTicker(name)) return change;
        const answer = await findStockPrice(name);
        const found = "found" in answer ? answer.found[0] : undefined;
        if (!found || (found.currency !== "USD" && found.currency !== "CAD")) return change;
        return { ...change, stock: { ...stock, price: cents(found.price), usd: found.currency === "USD" } };
      })),
    };
  }

  function changePlan({ changes }: ToolInput<"change_plan">): Job {
    type Change = (typeof changes)[number];
    const sayWhat = (change: Change, what: string): Problem => new Problem(`${change.name ?? change.ref ?? "One of the changes"} needs ${what}.`);
    const need = <Value,>(value: Value | undefined, change: Change, what: string): Value => {
      if (value === undefined) throw sayWhat(change, what);
      return value;
    };
    const lists = {
      categories: [] as NewCategory[], categoryChanges: [] as CategoryChange[], items: [] as NewItem[], itemChanges: [] as ItemChange[],
      assets: [] as NewAsset[], assetChanges: [] as AssetChange[], debts: [] as NewDebt[], debtChanges: [] as DebtChange[], stock: [] as StockChange[], gone: [] as string[],
    };
    for (const change of changes) {
      const { do: action, what, name, amount, every, in: place, kind, yearlyChange, interest, payment, saving, target } = change;
      if (action === "remove") {
        lists.gone.push(need(change.ref, change, "a ref"));
        continue;
      }
      if (action === "add") {
        const label = need(name, change, "a name");
        if (what === "category") lists.categories.push({ name: label, inside: place, saving, target });
        else if (what === "asset") lists.assets.push({ name: label, kind, value: need(amount, change, "an amount: what it’s worth today"), yearlyChange });
        else if (what === "debt") lists.debts.push({ name: label, owed: need(amount, change, "an amount: what is still owed"), interest: interest ?? 0, monthly: payment ?? 0, to: place });
        else if (what === "stock") lists.stock.push({ name: label, stock: need(change.stock, change, "stock: how many shares, and how they vest"), to: place });
        else if (what === "income" || what === "spending") {
          lists.items.push({ name: label, amount: need(amount, change, "an amount"), every, to: what === "income" ? "income" : need(place, change, 'a category (in), or "none"') });
        } else throw sayWhat(change, "what: income, spending, category, asset, debt or stock");
        continue;
      }
      const ref = need(change.ref, change, "a ref");
      const found = refs.find(ref);
      if (!found) {
        // A category may go by its name
        lists.categoryChanges.push({ ref, name, inside: place, saving, target });
        continue;
      }
      if (found.kind === "c") lists.categoryChanges.push({ ref, name, inside: place, saving, target });
      else if (found.kind === "g") lists.stock.push({ ref, name, stock: change.stock });
      else if (found.kind === "a") lists.assetChanges.push({ ref, name, kind, value: amount, yearlyChange });
      else if (found.kind === "i" && plan().budgetItems.find(({ id }) => id === found.id)?.debt) {
        lists.debtChanges.push({ ref, name, owed: amount, interest, monthly: payment });
      } else if (found.kind === "n" || found.kind === "i") lists.itemChanges.push({ ref, name, amount, every, to: place });
      else throw new Problem(`${ref} can’t be changed here, only removed.`);
    }
    coming = new Set([...lists.categories.map(({ name }) => name), ...lists.categoryChanges.flatMap(({ name }) => name ?? [])].map((name) => name.trim().toLowerCase()));
    const ready = [
      lists.categories.length > 0 && jobs.addCategories(lists.categories),
      lists.categoryChanges.length > 0 && jobs.changeCategories(lists.categoryChanges),
      lists.items.length > 0 && jobs.addItems(lists.items),
      lists.itemChanges.length > 0 && jobs.changeItems(lists.itemChanges),
      lists.assets.length > 0 && jobs.addAssets(lists.assets),
      lists.assetChanges.length > 0 && jobs.changeAssets(lists.assetChanges),
      lists.debts.length > 0 && jobs.addDebts(lists.debts),
      lists.stock.length > 0 && jobs.setStock(lists.stock),
      lists.debtChanges.length > 0 && jobs.changeDebts(lists.debtChanges),
      // Last, so that nothing is taken away from under what's still to come
      lists.gone.length > 0 && jobs.remove(lists.gone),
    ].filter((job) => job !== false);
    if (ready.length === 1) return ready[0];
    return {
      page: ready[0].page,
      first: ready[0].first,
      question: `Make ${plural(changes.length, "change")} to your plan?`,
      lines: ready.flatMap(({ lines, alwaysAsks }) => (alwaysAsks ? lines.map((line) => `Remove ${line}`) : lines)),
      yes: ready.some(({ alwaysAsks }) => alwaysAsks) ? "Do it" : undefined,
      alwaysAsks: ready.some(({ alwaysAsks }) => alwaysAsks),
      steps: ready.flatMap(({ steps }) => steps),
      did: `Made ${plural(changes.length, "change")} to your plan`,
      details: () => {
        const all = ready.map(({ details }) => details?.() ?? {});
        return { ...Object.assign({}, ...all), refs: all.flatMap((detail) => (detail.refs as string[] | undefined) ?? []) };
      },
    };
  }

  // -------------------------------------------------------------------------
  // Files
  // -------------------------------------------------------------------------

  function findFile(said: string): AttachedFile {
    const files = host.files?.() ?? [];
    const file = files.find(({ ref }) => ref === said.trim().toLowerCase());
    if (!file) throw new Problem(files.length === 0 ? "No file is attached. The person can add one with the paperclip." : `There’s no file ${said}. There is ${files.map(({ ref }) => ref).join(", ")}.`);
    return file;
  }

  function readFile({ file: said, from, find }: ToolInput<"read_file">): ToolResult {
    const file = findFile(said);
    const part = readPart(file, { from, find });
    if (!part) throw new Problem(find ? `Nothing in ${said} has all of those words${from ? ` from line ${from} on` : ""}. Try fewer words.` : `${said} ends before that.`);
    return { did: `Read ${file.name.slice(0, 40)}`, ...part };
  }

  /** Which file each was added from, so that the next part of a statement isn't taken for the last. */
  const addedFrom = new Map<string, string>();

  async function addPurchases({ file: said, swap = false, lines = [] }: ToolInput<"add_purchases">): Promise<Job> {
    const file = said ? findFile(said) : null;
    const bank = file && "bank" in file.content ? file.content.bank : undefined;
    const source = file?.ref ?? "";
    const isWhole = lines.length === 0;
    if (isWhole && !bank) throw new Problem(file ? `${said} isn’t a bank export the page can take as it is. Use read_file, then give its purchases as lines.` : "Give a file or lines.");
    const rows: BankRow[] = isWhole
      ? bank!.rows.map((row) => (swap ? { ...row, amount: -row.amount } : row))
      : lines.map(({ on, shop, amount, in: isIn }) => ({ date: on, label: shop.replace(/\s+/g, " ").trim(), amount: isIn ? -amount : amount }));
    const today = localToday();
    const { first, last } = sumBank({ rows });
    const late = isWhole ? undefined : rows.find(({ date }) => date > today);
    if (late) throw new Problem(`${late.date} hasn’t happened yet. Check the year on the statement.`);

    // A few days around it, as banks post the same purchase on different days
    const around = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
    const range = rangeBetween(around(first, -3), around(last, 3));
    await books.openMonth(range ? getScope(range) : "all");
    const work = () => {
      // A statement and an export name shops differently, so lines that were read are compared more loosely
      const twins = isWhole ? null : findTwins(rows, log().transactions.filter(({ id }) => addedFrom.get(id) !== source));
      const result = addRows(log(), plan(), twins ? rows.filter((row) => !twins.has(row)) : rows);
      return { ...result, duplicates: result.duplicates + (twins?.size ?? 0) };
    };
    const { added, duplicates } = work();
    if (added.length === 0) throw new Problem(`All ${rows.length} of them are there already, so nothing was added.`);
    const newest = added.reduce((latest, row) => (row.date > latest.date ? row : latest));
    const { spent, moneyIn } = sumBank({ rows: added });
    const did = `Added ${plural(added.length, "purchase")}`;
    let done = { added, duplicates };
    return {
      page: () => openOverview(newest.date.slice(0, 7)),
      question: `Add ${plural(added.length, "purchase")}?`,
      lines: [
        `${formatMoney(spent)} out${moneyIn > 0 ? ` and ${formatMoney(moneyIn)} in` : ""}, ${first} to ${last}`,
        ...[...added].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 8).map(({ date, label, amount }) => `${date} ${label}: ${formatMoney(Math.abs(amount))}${amount < 0 ? " in" : ""}`),
        ...(added.length > 8 ? [`and ${added.length - 8} more`] : []),
        ...(duplicates > 0 ? [`${duplicates} already here, so left out`] : []),
      ],
      yes: "Add",
      commit: async () => {
        // Again, in case something changed while the person was asked
        const result = work();
        done = result;
        host.apply(() => host.budget().updateSpending(result.log, did));
        for (const { id } of result.added) addedFrom.set(id, source);
        if (file) file.isImported = true;
      },
      steps: [() => {
        const shown = done.added.find(({ date }) => date === newest.date);
        return shown ? `[data-transaction="${shown.id}"]` : null;
      }],
      did,
      details: () => ({
        added: done.added.length, alreadyThere: done.duplicates, givenInAll: sumBank({ rows }), addedOnly: { spent, moneyIn },
        notSortedYet: done.added.filter(({ target }) => target === undefined).length,
        ...(isWhole && bank!.unreadable > 0 && { linesThatCouldNotBeRead: bank!.unreadable }),
      }),
    };
  }

  async function carryOut(job: Job): Promise<ToolResult> {
    const { steps, did, details } = job;
    if (host.isManual() || job.alwaysAsks) {
      const isAllowed = await host.ask({ title: job.question, lines: job.lines, yes: job.yes ?? "Yes" });
      if (!isAllowed) return { did: "Left it as it was", cancelled: true };
    }
    await job.prepare?.();
    if (job.page) await visit(job.page);
    // First there, then the change. A list is one trip: from then on only the outline moves
    const first = job.first?.();
    if (first) await flyTo(first);
    if (job.commit) {
      if (host.isStopped()) return { did: "Stopped", problem: "The person stopped it before anything changed." };
      await job.commit();
    }
    const pace = paceOf(steps.length);
    for (const step of steps) {
      // What has been done stays, and one Undo takes it back
      if (host.isStopped() && job.commit) break;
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
    const { name, kind, keep = false } = input;
    const thisMonth = toMonthKey(new Date());
    const made = toScenario(input, plan(), thisMonth);
    if ("problem" in made) throw new Problem(made.problem);
    const { template, scenario } = made;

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
    if (isPurchase(scenario)) {
      const cost = getCost(scenario);
      const months = getMonthsToSave(buyNow(scenario).price, left);
      if (scenario.loan) {
        facts.push(`about ${formatWholeMoney(summarizeLoan(scenario, scenario.loan).payment)} a month for ${plural(scenario.loan.months, "month")}`);
        facts.push(`${formatWholeMoney(cost.interest)} more than paying outright`);
      }
      if (months && scenario.kind === "purchase") facts.push(`${plural(months, "month")} of what’s left over buys it outright`);
    } else if (scenario.kind !== "cash") facts.push(...getBreakdown(scenario).map(({ label, amount }) => `${label} ${formatWholeMoney(amount)}`));
    else facts.push(`${formatWholeMoney(Math.abs(scenario.amount))} ${scenario.amount < 0 ? "less" : "more"}${scenario.repeats === "monthly" ? " each month" : ""}`);
    return {
      did: `Tried ${name} in Lab`,
      summary: `${name}: ${facts.join(", ")}.`,
      facts: {
        startsIn: monthName(scenario.startMonth),
        ...((scenario.kind === "pay" || scenario.kind === "shares" || scenario.kind === "grant") && {
          estimate: Object.fromEntries(getBreakdown(scenario).map(({ label, amount }) => [label, cents(amount)])),
          salaryNow: scenario.pay.gross,
          ...(scenario.isEstimated && { salaryNowIs: "worked back from take-home pay" }),
          ...(scenario.kind === "shares" && scenario.counted && { alreadyInNetWorth: scenario.counted.value }),
        }),
        ...(isPurchase(scenario) && {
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

  async function ask({ queries = [], transfers }: ToolInput<"query_purchases">): Promise<ToolResult> {
    if (queries.length === 0 && !transfers) throw new Problem("Give at least one question, or transfers.");
    const { total, answers, moves } = await books.look({ queries: queries.map((query) => toBookQuery(plan(), query, refs)), transfers, today: localToday() });
    if (total === 0) throw new Problem("There are no purchases yet. They come from Lunch Money or a bank file: Overview has both.");
    const ready = answers.map((answer) => {
      if ("problem" in answer) throw new Problem(answer.problem);
      return withRefs(answer, refs);
    });
    const shown = ready.find(({ title }) => title);
    if (shown) {
      await visit(goTo("plan"));
      host.apply(() => setBoard({ id: createId(), answer: shown, about: queries[ready.indexOf(shown)].text }));
      await flyTo("[data-assistant-board]");
    }
    return { did: `Looked through ${plural(total, "purchase")}`, answers: ready satisfies Answer[], ...(moves && { transfers: toBriefMoves(moves, refs) }) };
  }

  async function rewind(day?: string, since?: string): Promise<ToolResult> {
    if (!host.past) throw new Problem("Only an account remembers the past. The person has to sign in first.");
    const today = localToday();
    const ahead = [day, since].find((one) => one && one > today);
    if (ahead) throw new Problem(`${ahead} hasn’t come yet. Rewind is for the past, look_ahead for what’s coming.`);
    if (since && since >= (day ?? today)) throw new Problem("since has to be before day.");
    await visit(goTo("rewind"));
    const found = await rewindTo(day);
    if (!found) throw new Problem("Rewind couldn’t be read just now. Try again in a moment.");
    if (found.past.days.length === 0) throw new Problem("There’s nothing to look back on yet. Rewind fills up from Lunch Money, or from what happened before: change_past.");
    await flyTo(REWIND_DAY);
    return { did: `${day ? "Went to" : "Opened Rewind at"} ${formatDay(found.past.days[found.step])}`, ...describeDay(found.past, found.step, { asked: day, since }) };
  }

  async function show({ page, range: code, list, side, kind = [], look, day, since }: ToolInput<"show">): Promise<ToolResult> {
    if (page === "rewind") return rewind(day, since);
    const asked = code === undefined ? null : readRange(code);
    if (code !== undefined && !asked) throw new Problem(`${code} isn’t a range. Use one like 2026-11, 2026, 3m, 2026-10-05..2026-11-20 or all.`);
    if (page === "overview") {
      if (asked) await books.openMonth(getScope(asked));
      await visit(() => {
        if (asked) openOverview(asked.code);
        else setDashboardView("overview");
        if (list) setListShape(list);
      });
      return { did: `Opened Overview${asked ? `, ${describeRange(asked)}` : ""}`, showing: describeRange(readRangeFor("overview")) };
    }
    const isActual = page === "flow" && (side === "actual" || (side === undefined && Boolean(asked || look || kind.length > 0)));
    if (!isActual) {
      await visit(() => (page === "flow" && side ? openFlow(side) : setDashboardView(page)));
      return { did: `Opened ${VIEW_NAMES[page]}` };
    }
    const range = asked ?? readRangeFor("flow");
    // First the days, then the page: otherwise both would ask for them
    await books.openMonth(getScope(range));
    if (!log().transactions.some(({ date }) => isInRange(date, range))) {
      throw new Problem(`There are no purchases in ${describeRange(range)}. Try other days. Purchases come from a bank file or Lunch Money.`);
    }
    await visit(() => openFlow("actual", range));
    if (kind.length > 0 || look) await showInExplore({ kind, look: look === "streams" ? "flow" : look });
    return { did: `Opened ${kind.at(-1) ?? "what was spent"} in Flow`, showing: describeRange(range) };
  }

  async function lookAhead({ years = [], months = [] }: ToolInput<"look_ahead">): Promise<ToolResult> {
    const wanted = [...months, ...years.map((year) => Math.round(year * 12))].sort((a, b) => a - b);
    if (wanted.length === 0) throw new Problem("Say how far ahead, in months or years.");
    const longest = wanted[wanted.length - 1];
    const name = (count: number) => (count % 12 === 0 ? plural(count / 12, "year") : plural(count, "month"));
    await visit(goTo("future"));
    await showAhead(longest);
    const values = projectNetWorth({ ...getNetWorthOutlook(plan(), longest).netWorth, months: longest });
    const now = toMonthKey(new Date());
    return {
      did: `Looked ${name(longest)} ahead`,
      netWorthNow: cents(getNetWorth(plan())),
      points: wanted.map((count) => ({ in: name(count), month: monthName(addMonths(now, count)), netWorth: cents(values[count]) })),
    };
  }

  /** Whether the model has seen what's in Rewind, or it could add something twice. */
  let knowsPast = false;

  async function changePast({ look, read = [], save = [], join = [], remove = [] }: ToolInput<"change_past">): Promise<ToolResult> {
    const { past } = host;
    if (!past) throw new Problem("Only an account remembers the past. The person has to sign in first.");
    if (!look && read.length + save.length + join.length + remove.length === 0) throw new Problem("Say what to do: look, read, save, join or remove.");
    if (join.length > 0 && save.length + remove.length > 0) throw new Problem("Join first, by itself. What is there changes with it.");
    const today = localToday();
    const listings = await past.list();
    /** The same thing has another reference in the plan. */
    const onScreen = ({ appId, loanAppId }: PastListing) => {
      const isAsset = plan().settings.assets?.some(({ id }) => id === appId);
      const named = [isAsset && refs.of("a", appId), plan().budgetItems.some(({ id }) => id === appId) && refs.of("i", appId)].find(Boolean);
      const itsLoan = loanAppId && plan().budgetItems.some(({ id }) => id === loanAppId) && refs.of("i", loanAppId);
      return [named && `, ${named} on the screen`, itsLoan && `, its loan is ${itsLoan}`].filter(Boolean).join("");
    };
    const here = listings.map((listing) => `${refs.of("p", `${listing.accountId}|${listing.assetId}`)} ${describeListing(listing)}${onScreen(listing)}`);
    const find = (said: string) => {
      const found = refs.find(said);
      const listing = found?.kind === "p" ? listings.find(({ accountId, assetId }) => found.id === `${accountId}|${assetId}`) : undefined;
      if (!listing) throw new Problem(`There’s nothing called ${said} in Rewind. Use look.`);
      return listing;
    };
    const isNew = save.some(({ ref }) => !ref);
    if (isNew && !knowsPast && listings.length > 0) {
      knowsPast = true;
      return { did: "Checked what’s there already", problem: "Nothing is saved yet. These are there already: give the ref of any that is the same thing, then save again.", here };
    }
    if (look) knowsPast = true;
    const details = await Promise.all(read.map(async (said) => {
      const known = await past.read(find(said));
      return { ref: said, ...(known ? toDetails(known) : { nothing: "No past can be told about this one" }) };
    }));
    const looked = { ...(look && { here: here.length > 0 ? here : "nothing yet" }), ...(read.length > 0 && { details }) };
    if (save.length + join.length + remove.length === 0) return { did: "Looked at what’s in Rewind", ...looked };

    const twice = save.flatMap(({ ref }) => ref ?? []).find((ref, index, all) => all.indexOf(ref) !== index);
    if (twice) throw new Problem(`${twice} is in there twice. Put it in one entry.`);
    const ready = await Promise.all(save.map(async (entry) => {
      const listing = entry.ref ? find(entry.ref) : null;
      const loanListing = entry.loanRef ? find(entry.loanRef) : null;
      const payer = entry.paidBy ? findTarget(entry.paidBy) : null;
      return readEntry(entry, { listing, before: listing && await past.read(listing), others: listings, today,
        ...(loanListing && { itsLoan: { listing: loanListing, before: await past.read(loanListing) } }),
        ...(payer && { plan: plan().budgetItems.some(({ id }) => id === payer) ? { itemId: payer } : { categoryId: payer } }) });
    }));
    const going = [...new Set(remove)].map(find);
    // What's known moves to the one without a past
    const joining = join.map(({ one, other }) => {
      const two = [find(one), find(other)];
      return two[0].hasPast ? { from: two[0], into: two[1] } : { from: two[1], into: two[0] };
    });
    const count = ready.length + going.length + joining.length;
    const isAllowed = await host.ask({
      title: joining.length > 0 ? `Join ${joining.length === 1 ? "these two" : `these ${joining.length} pairs`} into one?` : ready.length === 0 ? `Remove ${nameSome(going.map(({ name }) => name), "things")} from Rewind?` : `Save ${count === 1 ? "this" : `these ${count}`} to Rewind?`,
      lines: [...ready.flatMap(({ lines }) => lines), ...joining.map(({ from, into }) => `${from.name} and ${into.name} are the same`), ...going.map(({ name, isFed }) => `${isFed ? "Forget the past of" : "Remove"} ${name}`), "Undo doesn’t cover this. You can change it in Rewind."],
      yes: joining.length > 0 ? "Join" : ready.length === 0 ? "Remove" : "Save",
    });
    if (!isAllowed) return { did: "Left it as it was", cancelled: true };

    // Each is saved by itself, so what worked stays and the rest is named
    const saved: Record<string, unknown>[] = [];
    const failed: { name: string; why: string }[] = [];
    const attempt = async (name: string, work: () => Promise<void>, details = {}) => {
      if (host.isStopped()) return void failed.push({ name, why: "The person stopped it." });
      try {
        await work();
        saved.push({ name, ...details });
      } catch (error) {
        failed.push({ name, why: error instanceof PastProblem ? error.message : "That didn’t go through. It may have been saved all the same: look before trying again." });
      }
    };
    await books.finish();
    for (const { name, past: entry, facts } of ready) await attempt(name, () => past.save(entry), facts);
    for (const two of joining) await attempt(`${two.from.name} and ${two.into.name}`, () => past.join(two), { joined: true });
    for (const listing of going) await attempt(listing.name, () => past.remove(listing), { removed: true });
    await past.follow();
    if (saved.length > 0) {
      // Rewind reads itself again when it's open
      const isThere = host.page() === "rewind";
      if (!isThere) await visit(goTo("overview"));
      await flyTo(isThere ? REWIND_DAY : NET_WORTH);
      // Its line comes with choosing it
      if (!isThere && typeof document !== "undefined") host.apply(() => document.querySelector<HTMLElement>(NET_WORTH)?.click());
    }
    return {
      did: saved.length === 0 ? "That didn’t work" : `${ready.length === 0 ? "Removed" : "Saved"} ${nameSome(saved.map(({ name }) => String(name)), "things")} ${ready.length === 0 ? "from" : "to"} Rewind`,
      ...looked, saved,
      ...(failed.length > 0 && { failed, ...(saved.length === 0 && { problem: failed.map(({ name, why }) => `${name}: ${why}`).join(" ") }) }),
    };
  }

  /** Purchases to remove can be from any month, and removing works on what the page has. */
  async function bringPurchases({ changes }: ToolInput<"change_plan">): Promise<void> {
    const ids = changes.flatMap(({ do: action, ref }) => {
      const found = action === "remove" && ref ? refs.find(ref) : null;
      return found?.kind === "t" && !log().transactions.some(({ id }) => id === found.id) ? [found.id] : [];
    });
    if (ids.length > 0) await books.bring(ids);
  }

  async function carryOutTool(name: ToolName, input: unknown): Promise<ToolResult> {
    switch (name) {
      case "change_plan":
        try {
          await bringPurchases(input as ToolInput<"change_plan">);
          return await carryOut(changePlan(await withPrices(input as ToolInput<"change_plan">)));
        } finally {
          coming = new Set();
        }
      case "organize_purchases":
        return carryOut(await organize(input as ToolInput<"organize_purchases">));
      case "read_file":
        return readFile(input as ToolInput<"read_file">);
      case "add_purchases":
        return carryOut(await addPurchases(input as ToolInput<"add_purchases">));
      case "query_purchases":
        return ask(input as ToolInput<"query_purchases">);
      case "calculate": {
        const known = new Map<string, number>();
        for (const { name, formula } of (input as ToolInput<"calculate">).steps) {
          try {
            known.set(name.toLowerCase(), calculate(formula, known));
          } catch (error) {
            throw new Problem(`${name}: ${error instanceof Error ? error.message : "that formula doesn’t work"}.`);
          }
        }
        return { did: "Did the maths", results: Object.fromEntries([...known].map(([key, value]) => [key, Math.round(value * 1e4) / 1e4])) };
      }
      case "show":
        return show(input as ToolInput<"show">);
      case "change_past":
        return changePast(input as ToolInput<"change_past">);
      case "try_in_lab":
        return tryInLab(input as ToolInput<"try_in_lab">);
      case "look_ahead":
        return lookAhead(input as ToolInput<"look_ahead">);
      case "undo": {
        const { canUndo, undo } = host.budget();
        if (!canUndo) return { did: "Nothing to undo", problem: "There’s nothing to undo." };
        host.apply(undo);
        await books.finish();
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
        if (error instanceof Problem || error instanceof BooksProblem || error instanceof PastProblem) return { did: "That didn’t work", problem: error.message };
        console.error("Assistant:", error);
        return { did: "That didn’t work", problem: "Something went wrong on the page." };
      }
    },
    /** With books elsewhere, whoever keeps those says what's in them. */
    describeScreen: () => {
      const at = host.page() === "rewind" ? readRewound() : null;
      const page = VIEW_NAMES[host.page()] + (at ? `, at ${at.day} with a net worth of ${Math.round(at.total)}` : "");
      return host.books ? describePlan(plan(), refs, page, localToday()) : describeScreen(plan(), log(), refs, page, localToday());
    },
  };
}

export type Driver = ReturnType<typeof createDriver>;
