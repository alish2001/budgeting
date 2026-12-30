import { afterEach, describe, expect, test } from "bun:test";
import { applyImport, needsRate, type ImportedData } from "@/lib/account-import";
import { guessRate } from "@/lib/debt-rates";
import { getNetWorth } from "@/lib/assets";
import { draftPlan, getUsualArrangement, headingFor } from "@/lib/plan-draft";
import { normalizeDebt } from "@/lib/budget-normalize";
import { createHistory, historyReducer } from "@/lib/budget-context";
import { createDefaultPlan, planFromSerialized, serializePlan } from "@/lib/budget-plan";
import { getDebts } from "@/lib/debt";
import { LunchMoneyError, readLunchMoney, type LunchMoneyProgress } from "@/lib/lunch-money";
import { SAMPLE_PLAN } from "@/lib/sample-plan";
import {
  addRows,
  EMPTY_SPENDING,
  mergeSpending,
  NOT_SPENDING,
  sortTransaction,
  summarizeMonth,
  TRANSFER,
} from "@/lib/spending";
import type { BudgetPlan, Repayment } from "@/types/budget";

const account = (id: number, type: string, balance: string, more: object = {}) => ({
  id,
  name: `Account ${id}`,
  display_name: null,
  institution_name: "TD",
  type,
  subtype: null,
  balance,
  currency: "cad",
  to_base: Number(balance),
  status: "active",
  ...more,
});
const purchase = (id: number, date: string, payee: string, amount: number, more: object = {}) => ({
  id,
  date,
  payee,
  amount: amount.toFixed(4),
  to_base: amount,
  currency: "cad",
  category_id: null,
  is_pending: false,
  status: "reviewed",
  is_split_parent: false,
  group_parent_id: null,
  ...more,
});

const ROUTES: Record<string, unknown> = {
  "/me": { id: 1, primary_currency: "cad", budget_name: "Home" },
  "/manual_accounts": {
    manual_accounts: [
      account(1, "real estate", "650000.0000", { display_name: "Condo" }),
      account(2, "other liability", "1200.0000", { display_name: "Owed to Sam" }),
      account(3, "cash", "900.0000", { status: "closed" }),
    ],
  },
  "/plaid_accounts": {
    plaid_accounts: [
      account(1, "depository", "5000.1200", { display_name: "Chequing" }),
      account(2, "depository", "-80.0000", { display_name: "Overdrawn" }),
      account(3, "credit", "800.0000", { display_name: "Visa" }),
      account(4, "credit", "-25.0000", { display_name: "Overpaid card" }),
      account(5, "investment", "40000.0000", { display_name: "RRSP" }),
      account(6, "investment", "1000.0000", { display_name: "Euro fund", currency: "eur", to_base: 1600 }),
    ],
  },
  "/crypto/manual": { crypto_manual: [{ id: 1, name: "Bitcoin", symbol: "btc", balance: "0.5", to_base: null }] },
  "/crypto/synced": {
    crypto_synced: [
      { id: 9, provider: "kraken", display_name: null, balances: [{ to_base: 100.5 }, { to_base: 20 }] },
    ],
  },
  "/categories": {
    categories: [
      {
        id: 10, name: "Food", is_group: true, is_income: false, exclude_from_totals: false,
        children: [
          { id: 11, name: "Groceries", is_income: false, exclude_from_totals: false },
          { id: 12, name: "Restaurants", is_income: false, exclude_from_totals: false },
        ],
      },
      { id: 13, name: "Pets", is_income: false, exclude_from_totals: false },
      { id: 14, name: "Pay", is_income: true, exclude_from_totals: false },
      { id: 15, name: "Transfers", is_income: false, exclude_from_totals: true },
    ],
  },
};

const PURCHASES = [
  purchase(1, "2026-12-03", "Loblaws", 80, { category_id: 11 }),
  purchase(2, "2026-12-04", "Loblaws", -10, { category_id: 11 }),
  purchase(3, "2026-12-05", "Pet Valu", 45, { category_id: 13 }),
  purchase(4, "2026-12-06", "Vet", 200, { category_id: 13 }),
  purchase(5, "2026-12-15", "Acme", -2700, { category_id: 14 }),
  purchase(6, "2026-12-16", "To savings", 500, { category_id: 15 }),
  purchase(7, "2026-12-17", "Pending", 9, { is_pending: true }),
  purchase(8, "2026-12-18", "Part of a group", 9, { group_parent_id: 3 }),
  purchase(9, "2026-12-19", "Noodles", 30, { category_id: 12 }),
  purchase(10, "2026-12-20", "Mystery", 12),
];

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });

function serve(respond: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: URL; init: RequestInit }[] = [];
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, init });
    return respond(url, init);
  }) as typeof fetch;
  return calls;
}

function serveAccount(purchases: object[] = PURCHASES, routes = ROUTES) {
  return serve((url) => {
    const path = url.pathname.replace("/v2", "");
    if (path !== "/transactions") return json(routes[path]);
    const offset = Number(url.searchParams.get("offset"));
    const limit = Number(url.searchParams.get("limit"));
    return json({
      transactions: purchases.slice(offset, offset + limit),
      has_more: offset + limit < purchases.length,
    });
  });
}

const waits: number[] = [];
const read = (onProgress: (progress: LunchMoneyProgress) => void = () => {}) =>
  readLunchMoney({
    key: "secret-key",
    since: "2026-10-01",
    until: "2026-12-29",
    signal: new AbortController().signal,
    onProgress,
    wait: async (ms) => void waits.push(ms),
  });
const everything = (data: ImportedData) => ({
  accountIds: new Set(data.accounts.map(({ id }) => id)),
  withTransactions: true,
  replacesUnlisted: true,
});

describe("reading Lunch Money", () => {
  test("accounts land on the right side, in the person’s own currency", async () => {
    serveAccount();
    const { accounts, unpriced, currency } = await read();
    expect(currency).toBe("CAD");
    expect(accounts.map(({ label, side, kind, value }) => [label, side, kind, value])).toEqual([
      ["Condo", "own", "home", 650000],
      ["Owed to Sam", "owe", "cash", 1200],
      ["TD Account 3", "own", "cash", 0],
      ["Chequing", "own", "cash", 5000.12],
      ["Overdrawn", "owe", "cash", 80],
      ["Visa", "owe", "cash", 800],
      ["Overpaid card", "own", "cash", 25],
      ["RRSP", "own", "retirement", 40000],
      ["Euro fund", "own", "invested", 1600],
      ["Kraken", "own", "invested", 120.5],
    ]);
    expect(unpriced).toEqual(["Bitcoin"]);
  });

  test("the key stays in the header, and only reading is asked for", async () => {
    const calls = serveAccount();
    await read();
    for (const { url, init } of calls) {
      expect(url.href).not.toContain("secret-key");
      expect(init.method ?? "GET").toBe("GET");
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer secret-key");
    }
  });

  test("every page, counted as it goes", async () => {
    const many = Array.from({ length: 1201 }, (_, index) => purchase(index + 1, "2026-11-02", "Shop", 1));
    const calls = serveAccount(many);
    const counts: number[] = [];
    const { transactions } = await read(({ transactions: count }) => counts.push(count));
    expect(transactions).toHaveLength(1201);
    expect(calls.filter(({ url }) => url.pathname.endsWith("/transactions"))).toHaveLength(3);
    expect([...new Set(counts)]).toEqual([0, 500, 1000, 1201]);
  });

  test("says what went wrong", async () => {
    const reasonOf = (promise: Promise<unknown>) =>
      promise.then(
        () => null,
        (error) => (error instanceof LunchMoneyError ? error.reason : error),
      );
    const calls = serve(() => json({ message: "Unauthorized" }, 401));
    expect(await reasonOf(read())).toBe("key");
    expect(calls).toHaveLength(1);
    serve(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await reasonOf(read())).toBe("unreachable");
    serve(() => json({}, 500));
    expect(await reasonOf(read())).toBe("failed");
    // A renamed field isn't an empty account.
    serve(() => json({ surprise: [] }));
    expect(await reasonOf(read())).toBe("failed");
    waits.length = 0;
    serve(() => json({}, 429, { "Retry-After": "7" }));
    expect(await reasonOf(read())).toBe("busy");
    expect(waits).toEqual([7000, 7000, 7000]);
  });
});

describe("importing it", () => {
  const load = async (purchases?: object[]) => {
    serveAccount(purchases);
    return read();
  };

  test("balances become assets and debts", async () => {
    const data = await load();
    const { plan } = applyImport(createDefaultPlan(), EMPTY_SPENDING, data, everything(data));
    expect(getNetWorth(plan)).toBeCloseTo(650000 + 5000.12 + 25 + 40000 + 1600 + 120.5 - 1200 - 80 - 800, 2);
    expect(getDebts(plan).map(({ label, amount, categoryId }) => [label, amount, categoryId])).toEqual([
      ["Owed to Sam", 0, null],
      ["Visa", 0, null],
      ["Overdrawn", 0, null],
    ]);
    // The account names of bare debts stay off a shared plan, but in a saved one.
    expect(JSON.stringify(serializePlan(plan))).not.toContain("Visa");
    expect(JSON.stringify(serializePlan(plan, { includePrivate: true }))).toContain("Visa");
  });

  test("credit cards are assumed paid every statement until someone says otherwise", async () => {
    serveAccount(PURCHASES, {
      ...ROUTES,
      "/plaid_accounts": {
        plaid_accounts: [
          account(3, "credit", "800.0000", { display_name: "Visa" }),
          account(8, "credit", "300.0000", { display_name: "Home", subtype: "line of credit" }),
        ],
      },
    });
    const data = await read();
    const repaymentOf = (plan: BudgetPlan, label: string) =>
      getDebts(plan).find((item) => item.label === label)?.debt.repayment;
    const withVisa = (plan: BudgetPlan, repayment: Repayment | undefined, amount = 0): BudgetPlan => ({
      ...plan,
      budgetItems: plan.budgetItems.map((item) =>
        item.label === "Visa" ? { ...item, amount, debt: { ...item.debt!, repayment } } : item,
      ),
    });
    const again = (plan: BudgetPlan) => applyImport(plan, EMPTY_SPENDING, data, everything(data)).plan;
    const assumed = { kind: "statement", isAssumed: true } as const;

    const plan = again(createDefaultPlan());
    expect(repaymentOf(plan, "Visa")).toEqual(assumed);
    expect(normalizeDebt({ balance: 1, repayment: assumed })?.repayment).toEqual(assumed);
    expect(repaymentOf(plan, "Home")).toBeUndefined();
    expect(repaymentOf(plan, "Owed to Sam")).toBeUndefined();

    // One imported before this was assumed catches up; a person's own answer stays.
    expect(repaymentOf(again(withVisa(plan, undefined)), "Visa")).toEqual(assumed);
    expect(repaymentOf(again(withVisa(plan, { kind: "statement" })), "Visa")).toEqual({ kind: "statement" });
    expect(repaymentOf(again(withVisa(plan, undefined, 100)), "Visa")).toBeUndefined();
  });

  test("a second import updates balances and keeps what was filled in", async () => {
    const data = await load();
    const first = applyImport(createDefaultPlan(), EMPTY_SPENDING, data, everything(data)).plan;
    const edited = {
      ...first,
      budgetItems: first.budgetItems.map((item) =>
        item.label === "Visa" ? { ...item, amount: 100, debt: { ...item.debt!, annualRate: 20 } } : item,
      ),
      settings: {
        ...first.settings,
        assets: first.settings.assets!.map((asset) =>
          asset.label === "Euro fund" ? { ...asset, label: "Europe", kind: "retirement" as const } : asset,
        ),
      },
    };
    const later = {
      ...data,
      accounts: data.accounts.map((entry) =>
        entry.label === "Visa"
          ? { ...entry, value: 650 }
          : entry.label === "Euro fund"
            ? { ...entry, value: 1700 }
            : entry.label === "Overdrawn"
              ? { ...entry, side: "own" as const, value: 10 }
              : entry.label === "Owed to Sam"
                ? { ...entry, value: 0 }
                : entry,
      ),
    };
    const { plan } = applyImport(edited, EMPTY_SPENDING, later, everything(later));
    expect(getDebts(plan)).toHaveLength(1);
    expect(getDebts(plan)[0]).toMatchObject({ amount: 100, debt: { balance: 650, annualRate: 20 } });
    const assets = plan.settings.assets!;
    expect(assets).toHaveLength(first.settings.assets!.length + 1);
    expect(assets.find(({ label }) => label === "Europe")).toMatchObject({ value: 1700, kind: "retirement" });
    expect(assets.find(({ label }) => label === "Overdrawn")?.value).toBe(10);
  });

  test("a net worth typed in earlier isn’t counted twice, and the sample makes way", async () => {
    const data = await load();
    const blank = createDefaultPlan();
    const typed = { ...blank, settings: { ...blank.settings, currentNetWorth: 700000 } };
    const { plan } = applyImport(typed, EMPTY_SPENDING, data, everything(data));
    expect(getNetWorth(plan)).toBeCloseTo(700000, 2);

    const sample = planFromSerialized(SAMPLE_PLAN);
    const replaced = applyImport(sample, EMPTY_SPENDING, data, everything(data)).plan;
    expect(replaced.incomeItems).toHaveLength(0);
    expect(replaced.budgetItems.every(({ debt }) => debt)).toBe(true);
  });

  const plan = { ...planFromSerialized(SAMPLE_PLAN), name: "Mine" };
  const idOf = (label: string) => plan.budgetItems.find((item) => item.label === label)!.id;

  test("purchases go where their category points, and the rest wait by category", async () => {
    const data = await load();
    const { log } = applyImport(plan, EMPTY_SPENDING, data, everything(data));
    const targets = Object.fromEntries(log.transactions.map(({ id, target }) => [id.split(":")[1], target]));
    expect(targets).toEqual({
      "1": idOf("Groceries"),
      // Money back from a shop comes off what was spent there.
      "2": idOf("Groceries"),
      "3": undefined,
      "4": undefined,
      "5": NOT_SPENDING,
      "6": TRANSFER,
      "9": idOf("Dining out"),
      "10": undefined,
    });
    const { unsorted, spent } = summarizeMonth(plan, log, "2026-12");
    expect(spent).toBe(80 - 10 + 45 + 200 + 30 + 12);
    expect(unsorted.map(({ label, total }) => [label, total])).toEqual([["Pets", 245], ["Mystery", 12]]);

    const sorted = sortTransaction(log, plan, "lunchmoney:3", idOf("Hobbies"), "category");
    expect(summarizeMonth(plan, sorted, "2026-12").unsorted).toHaveLength(1);
    const more = await load([...PURCHASES, purchase(11, "2026-12-21", "Pet Valu", 5, { category_id: 13 })]);
    const next = applyImport(plan, sorted, more, everything(more)).log;
    expect(next.transactions.find(({ id }) => id === "lunchmoney:11")?.target).toBe(idOf("Hobbies"));
  });

  test("importing again follows changes, and keeps what was sorted by hand", async () => {
    const data = await load();
    let { log } = applyImport(plan, EMPTY_SPENDING, data, everything(data));
    log = sortTransaction(log, plan, "lunchmoney:1", idOf("Travel"), "one");
    const later = await load([
      PURCHASES[0],
      { ...PURCHASES[2], category_id: 11, to_base: 50 },
      ...PURCHASES.slice(3),
    ]);
    const next = applyImport(plan, log, later, everything(later)).log;
    const find = (id: number) => next.transactions.find((entry) => entry.id === `lunchmoney:${id}`);
    expect(next.transactions).toHaveLength(7);
    expect(find(1)?.target).toBe(idOf("Travel"));
    expect(find(2)).toBeUndefined();
    expect(find(3)).toMatchObject({ target: idOf("Groceries"), amount: 50 });
  });

  test("a purchase already here from a bank file isn’t doubled", async () => {
    const { log } = addRows(EMPTY_SPENDING, plan, [
      { date: "2026-12-03", label: "LOBLAWS #1029", amount: 80 },
      { date: "2026-12-03", label: "SOMETHING ELSE", amount: 81 },
    ]);
    const data = await load();
    const next = applyImport(plan, log, data, everything(data)).log;
    expect(next.transactions).toHaveLength(9);
    // Nor by restoring a backup made before a purchase was renamed.
    const renamed = {
      ...next,
      transactions: next.transactions.map((entry) => ({ ...entry, label: `${entry.label} 2` })),
    };
    expect(mergeSpending(next, renamed).transactions).toHaveLength(9);
  });

  test("a bank file after Lunch Money adds only what’s missing, even with later dates", async () => {
    const data = await load();
    const { log } = applyImport(plan, EMPTY_SPENDING, data, everything(data));
    const rows = [
      { date: "2026-12-05", label: "LOBLAWS #1029 TORONTO", amount: 80 },
      { date: "2026-12-06", label: "VCA CANADA 114", amount: 200 },
      // The same amount at another shop a day later is another purchase.
      { date: "2026-12-07", label: "SOMETHING ELSE", amount: 200 },
      // So is a second one like it, and one from long after.
      { date: "2026-12-19", label: "NOODLES 12", amount: 30 },
      { date: "2026-12-19", label: "NOODLES 12", amount: 30 },
      { date: "2026-12-28", label: "PET VALU", amount: 45 },
    ];
    const result = addRows(log, plan, rows);
    expect(result.duplicates).toBe(3);
    expect(result.added.map(({ label }) => label)).toEqual(["SOMETHING ELSE", "NOODLES 12", "PET VALU"]);
    expect(addRows(result.log, plan, rows).added).toHaveLength(0);
    // Typed in by hand, it was meant.
    expect(addRows(log, plan, [rows[0]], { allowRepeats: true }).added).toHaveLength(1);
    // And the other way around, Lunch Money takes over the bank's rows.
    const bankFirst = addRows(EMPTY_SPENDING, plan, rows.slice(0, 2)).log;
    expect(applyImport(plan, bankFirst, data, everything(data)).log.transactions).toHaveLength(8);
  });

  describe("a plan from what’s usually spent", () => {
    const HISTORY = [
      // Starts part way through September, so averages start in October.
      purchase(1, "2026-09-20", "Loblaws", 999, { category_id: 11 }),
      purchase(2, "2026-10-04", "Loblaws", 500, { category_id: 11 }),
      purchase(3, "2026-11-04", "Loblaws", 700, { category_id: 11 }),
      // Once in two months still costs something every month.
      purchase(4, "2026-10-09", "Vet", 240, { category_id: 13 }),
      purchase(5, "2026-10-15", "Acme", -5000, { category_id: 14 }),
      purchase(6, "2026-11-15", "Acme", -5000, { category_id: 14 }),
      purchase(7, "2026-11-16", "To savings", 500, { category_id: 15 }),
      purchase(8, "2026-11-20", "Mystery", 30),
      // This month isn’t over. It’s sorted, but not averaged.
      purchase(9, "2026-12-02", "Noodles", 80, { category_id: 12 }),
    ];
    const loadHistory = async () => {
      serveAccount(HISTORY);
      return readLunchMoney({
        key: "secret-key", since: "2026-08-01", until: "2026-12-29",
        signal: new AbortController().signal, onProgress: () => {},
      });
    };

    test("averages whole months, by category", async () => {
      const draft = draftPlan(createDefaultPlan(), await loadHistory());
      expect(draft.months).toBe(2);
      expect(draft.uncategorized).toEqual({ monthly: 15, thisMonth: 0 });
      expect(draft.rows.map(({ label, amount, isIncome }) => [label, amount, isIncome])).toEqual([
        ["Pay", 5000, true],
        ["Groceries", 600, false],
        ["Pets", 120, false],
        ["Restaurants", 0, false],
      ]);
      expect(draft.rows.map((row) => headingFor(row, "starters"))).toEqual(["Income", "Needs", "Needs", "Wants"]);
    });

    test("averages the last year unless told otherwise, and says how much there is", async () => {
      serveAccount(Array.from({ length: 24 }, (_, index) => {
        const month = `${2025 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
        return purchase(index + 1, `${month}-02`, "Loblaws", index < 11 ? 100 : 400, { category_id: 11 });
      }).concat(purchase(90, "2026-12-03", "Who knows", 70)));
      const data = await readLunchMoney({
        key: "secret-key", since: "2025-01-01", until: "2026-12-29", signal: new AbortController().signal, onProgress: () => {},
      });
      const averages = [undefined, 3, 23].map((over) => {
        const { months, rows } = draftPlan(createDefaultPlan(), data, over);
        return [months, rows[0].amount];
      });
      expect(averages).toEqual([[12, 400], [3, 400], [23, 257]]);
      expect(draftPlan(createDefaultPlan(), data)).toMatchObject({ monthsAvailable: 23, uncategorized: { monthly: 0, thisMonth: 70 } });
      // It stays without a place, instead of going by its name.
      const { log } = applyImport(plan, EMPTY_SPENDING, { ...data, transactions: [{ id: "lunchmoney:1", date: "2026-12-03", label: "LOBLAWS", amount: 5, kind: "spending" }] }, everything(data));
      expect(log.transactions[0].target).toBeUndefined();
    });

    test("a group called Needs or Wants decides, before any name does", () => {
      const row = (...path: string[]) => ({ key: "", path, label: path.at(-1)!, isIncome: false, amount: 1 });
      expect([row("🎉 Wants", "Phone"), row("Wants", "Phone"), row("needs", "Tech"), row("Tech")].map((each) => headingFor(each, "starters")))
        .toEqual(["Wants", "Wants", "Needs", "Wants"]);
    });

    test("categories arrive as they were, with every purchase in its own", async () => {
      const data = await loadHistory();
      const blank = createDefaultPlan();
      const draft = draftPlan(blank, data);
      expect(getUsualArrangement(draft)).toBe("groups");
      const choices = { ...everything(data), draft: { rows: draft.rows, arrangement: "groups" as const } };
      const { plan: made, log } = applyImport(blank, EMPTY_SPENDING, data, choices);
      expect(made.categories.map(({ name }) => name)).toEqual(["Food", "Other"]);
      expect(made.incomeItems.map(({ label, amount }) => [label, amount])).toEqual([["Pay", 5000]]);
      const labelOf = (target?: string) => made.budgetItems.find(({ id }) => id === target)?.label ?? target;
      expect(log.transactions.map(({ target }) => labelOf(target))).toEqual([
        "Groceries", "Groceries", "Groceries", "Pets", NOT_SPENDING, NOT_SPENDING, TRANSFER, undefined, "Restaurants",
      ]);

      // Again changes nothing and offers nothing.
      const again = draftPlan(made, data);
      expect(again.rows).toHaveLength(0);
      expect(again.planned.map(({ label, amount }) => [label, amount])).toEqual([["Pay", 5000], ["Groceries", 600], ["Pets", 120], ["Restaurants", 0]]);
      expect(applyImport(made, log, data, everything(data)).log.transactions).toEqual(log.transactions);
    });

    test("fixes an import made before there were categories, and leaves typed amounts alone", async () => {
      const data = await loadHistory();
      const first = applyImport(plan, EMPTY_SPENDING, data, everything(data)).log;
      const log = sortTransaction(first, plan, "lunchmoney:4", idOf("Hobbies"), "category");
      const draft = draftPlan(plan, data);
      expect(draft.rows.map(({ label }) => label)).toEqual(["Pay", "Pets"]);
      const result = applyImport(plan, log, data, {
        ...everything(data), draft: { rows: draft.rows, arrangement: "starters" },
      });
      const pets = result.plan.budgetItems.find(({ label }) => label === "Pets")!;
      expect(pets.amount).toBe(120);
      expect(result.log.transactions.find(({ id }) => id === "lunchmoney:4")?.target).toBe(pets.id);
      expect(result.plan.budgetItems.find(({ label }) => label === "Groceries")?.amount).toBe(520);
      expect(result.plan.categories.map(({ name }) => name)).toEqual(plan.categories.map(({ name }) => name));
    });
  });

  test("debts start with a usual rate for their kind, and an entered one stays", async () => {
    const data = await load();
    const owed = data.accounts.filter((account) => needsRate(plan, account));
    expect(owed.map(({ label }) => label)).toEqual(["Owed to Sam", "Overdrawn"]);
    const guess = (label: string, owedAs = "loan", currency = "CAD") => guessRate({ label, owedAs }, currency)?.rate ?? null;
    expect([guess("Condo mortgage"), guess("RBC Line of Credit", "credit"), guess("Honda car loan"), guess("Thing"), guess("OSAP"), guess("Sam", "other liability"), guess("Loan", "loan", "USD")])
      .toEqual([4.7, 8.4, 6.5, 7.5, null, null, null]);

    const [sam] = owed;
    const first = applyImport(plan, EMPTY_SPENDING, data, { ...everything(data), rates: { [sam.id]: 3 } }).plan;
    const again = applyImport(first, EMPTY_SPENDING, data, { ...everything(data), rates: { [sam.id]: 9 } }).plan;
    expect(getDebts(again).find(({ label }) => label === sam.label)?.debt.annualRate).toBe(3);
    expect(needsRate(first, sam)).toBe(false);
  });

  test("one undo takes back the accounts and the purchases", async () => {
    const data = await load();
    const start = createHistory({ currentPlan: plan, savedBudgets: [], revision: 0, spending: EMPTY_SPENDING });
    const result = applyImport(plan, EMPTY_SPENDING, data, everything(data));
    const after = historyReducer(start, {
      type: "UPDATE_SPENDING", spending: result.log, plan: result.plan, label: "Imported", announce: true,
    });
    expect(getDebts(after.store.currentPlan)).toHaveLength(3);
    const undone = historyReducer(after, { type: "UNDO" });
    expect(undone.store.currentPlan).toBe(plan);
    expect(undone.store.spending).toBe(EMPTY_SPENDING);
  });
});
