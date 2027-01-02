import { beforeAll, describe, expect, test } from "bun:test";
import type { Database } from "@/backend/db";
import { createInPage } from "@/backend/in-page";
import { currency } from "@/backend/imports/batch";
import { findAssets, writeBatch } from "@/backend/imports/write";
import { migrate } from "@/backend/migrations";
import { createMoneySource } from "@/backend/money-source";
import { joinPast, listPast, readPast, removePast, savePast, type Past, type PastLoan, type PastShares, type PastThing } from "@/backend/past";
import { addPerson } from "@/backend/people";
import { loadState, saveState } from "@/backend/plan-store";
import { refreshEstimates } from "@/backend/prices/estimates";
import type { StockMarket } from "@/backend/prices/stocks";
import { refreshHeldStocks } from "@/backend/prices/stocks";
import { getHoldings, getMoments, getWorthHistory } from "@/backend/queries";
import { addSample } from "@/backend/sample";
import { createDefaultPlan } from "@/lib/budget-plan";
import { addMonthsTo, loanBalancesSince, regularPayment, type LoanTerms } from "@/lib/loan-history";
import { toPoints, holdingsAt } from "@/components/rewind/series";
import type { BudgetPlan } from "@/types/budget";

let database: Database;
let people = 0;
const TODAY = "2026-12-31";

beforeAll(async () => {
  database = await createInPage();
  await migrate(database);
  await findAssets(database, [currency("CAD"), currency("USD")]);
  await database.asSystem((db) => db.query("insert into prices (asset_id, on_date, price, source) select id, '2015-01-01', 0.8, 'test' from assets where symbol = 'CAD'"));
}, 30_000);

async function person(): Promise<string> {
  people += 1;
  const id = `00000000-0000-4000-9000-${String(people).padStart(12, "0")}`;
  await addPerson(database, id);
  return id;
}
const save = (me: string, past: Past) => savePast(database, me, past, TODAY);
const on = (me: string, day: string) => database.asUser(me, (db) => getHoldings(db, day));
const total = async (me: string, day: string) => Math.round((await on(me, day)).reduce((sum, { value }) => sum + value, 0) * 100) / 100;
const readBack = async (me: string, day: string, name: string) => {
  const row = (await on(me, day)).find(({ account }) => account === name)!;
  return database.asUser(me, (db) => readPast(db, { accountId: row.accountId, assetId: row.assetId }));
};

const terms = (rest: Partial<LoanTerms> = {}): LoanTerms => ({
  principal: 48_000, startedOn: "2022-01-10", compoundsPerYear: 12, rates: [{ startsOn: "2022-01-10", annualRate: 0 }],
  payments: [{ startsOn: "2022-01-10", amount: 1000, perYear: 12 }], months: 48, ...rest,
});
const at = (history: { on: string; value: number }[], day: string) => history.findLast((row) => row.on <= day)!.value;

describe("how a loan really went", () => {
  test("lump sums come off on their day, and paying the rest ends it", () => {
    const history = loanBalancesSince(terms({
      extras: [{ on: "2022-03-20", amount: 5000 }, { on: "2022-06-10", amount: 2000 }, { on: "2023-07-02", amount: null }],
    }), [], TODAY);
    expect(at(history, "2022-03-19")).toBe(46_000);
    expect(at(history, "2022-03-20")).toBe(41_000);
    // The payment and the lump sum fell on one day.
    expect(at(history, "2022-06-10")).toBe(36_000);
    expect(history.filter((row) => row.on === "2022-06-10")).toHaveLength(1);
    expect(history.at(-1)).toEqual({ on: "2023-07-02", value: 0 });
  });

  test("interest counts by the day around a lump sum", () => {
    const rates = [{ startsOn: "2022-01-10", annualRate: 12 }];
    const none = { payments: [{ startsOn: "2022-01-10", amount: 0, perYear: 12 }], months: null, rates };
    // Halfway through April 10 to May 10, half of what's owed goes.
    const [before, , after] = loanBalancesSince(terms({ ...none, startedOn: "2022-04-10", extras: [{ on: "2022-04-25", amount: 24_000 }] }), [], "2022-05-10");
    const middle = 48_000 * 1.01 ** 0.5 - 24_000;
    expect(before.value).toBe(48_000);
    expect(after.value).toBeCloseTo(middle * 1.01 ** 0.5, 1);
    // Paying nothing extra gives the plain answer.
    expect(loanBalancesSince(terms(none), [], "2022-04-10").at(-1)!.value).toBeCloseTo(48_000 * 1.01 ** 3, 1);
  });

  test("a loan with a term is over on its last payment, whatever the schedule", () => {
    for (const [perYear, compoundsPerYear, months] of [[12, 12, 48], [26, 12, 60], [24, 12, 36], [52, 12, 84], [12, 2, 300]] as const) {
      const amount = regularPayment({ principal: 48_000, annualRate: 6.99, compoundsPerYear, perYear, months });
      const history = loanBalancesSince(terms({
        startedOn: "2000-01-10", months, compoundsPerYear, rates: [{ startsOn: "2000-01-10", annualRate: 6.99 }], payments: [{ startsOn: "2000-01-10", amount, perYear }],
      }), [], TODAY);
      expect(history.length - 1).toBe(Math.round((months * perYear) / 12));
      expect(history.at(-1)!.value).toBe(0);
      expect(history.at(-2)!.value).toBeGreaterThan(amount * 0.5);
    }
  });

  test("a statement sets it right, and the payment after it still counts", () => {
    const history = loanBalancesSince(terms(), [{ on: "2022-02-20", value: 40_000 }], "2022-03-31");
    expect(history.map(({ value }) => value)).toEqual([48_000, 47_000, 40_000, 39_000]);
  });

  test("a line of credit goes up and down, and can start again from nothing", () => {
    const history = loanBalancesSince(terms({
      principal: 1000, months: null, payments: [{ startsOn: "2022-01-10", amount: 0, perYear: 12 }],
      extras: [{ on: "2022-02-01", amount: 1000 }, { on: "2022-06-01", amount: -500 }],
    }), [], "2022-07-01");
    expect(at(history, "2022-05-01")).toBe(0);
    expect(at(history, "2022-06-30")).toBe(500);
  });
});

const loan = (rest: Partial<PastLoan> = {}): PastLoan => ({
  isLine: false, principal: 70_000, down: 20_000, annualRate: 7, months: 48, payment: null, perYear: 12, events: [], ...rest,
});
const car = (rest: Partial<PastThing> = {}): PastThing => ({
  type: "thing", kind: "vehicle", name: "Coupe", boughtOn: "2023-03-15", price: 90_000, worthNow: 60_000, sold: null, loan: loan(), ...rest,
});

describe("things with a loan", () => {
  const events: PastLoan["events"] = [
    { kind: "extra", on: "2023-08-02", amount: 10_000 }, { kind: "extra", on: "2024-01-20", amount: 15_000.5 }, { kind: "payoff", on: "2024-09-15" },
  ];

  test("a car paid off early: owed less after each lump sum, gone from the plan, and still there to change", async () => {
    const me = await person();
    await save(me, car({ loan: loan({ events }) }));
    const owed = async (day: string) => Math.abs((await on(me, day)).find(({ account }) => account === "Coupe loan")?.value ?? 0);
    expect(await owed("2023-03-15")).toBe(70_000);
    // Less what interest came to since the last payment.
    expect((await owed("2023-08-01")) - (await owed("2023-08-02"))).toBeGreaterThan(9_700);
    expect(await owed("2024-09-14")).toBeGreaterThan(10_000);
    expect(await owed("2024-09-15")).toBe(0);
    expect(await total(me, TODAY)).toBe(60_000);
    expect((await database.asUser(me, getMoments)).map(({ label }) => label)).toEqual(["Bought Coupe", "Coupe loan paid off"]);
    await database.asUser(me, async (db, space) => {
      await saveState(db, space, { currentPlan: createDefaultPlan() }, { revision: 0, today: TODAY });
      const { currentPlan } = (await loadState(db, space))!;
      expect(currentPlan.budgetItems.filter(({ debt }) => debt)).toEqual([]);
      expect(currentPlan.settings.assets?.map(({ label, value }) => [label, value])).toEqual([["Coupe", 60_000]]);
    });

    const back = (await readBack(me, TODAY, "Coupe")) as PastThing;
    expect(back).toEqual(car({ accountId: back.accountId, loan: loan({ events }) }));
    // From its loan it's the same thing.
    expect(await readBack(me, "2023-05-01", "Coupe loan")).toEqual(back);

    // It wasn't paid off after all, and has another name.
    await save(me, { ...back, name: "Roadster", loan: loan() });
    const now = await on(me, TODAY);
    expect(now.map(({ account }) => account).sort()).toEqual(["Roadster", "Roadster loan"]);
    await removePast(database, me, { accountId: now[0].accountId, assetId: now[0].assetId }, TODAY);
    for (const table of ["accounts", "loan_terms", "loan_extras", "balances", "transactions", "assets where owner_id is not null"]) {
      expect(await database.asUser(me, (db) => db.query(`select 1 from ${table}`))).toEqual([]);
    }
  });

  test("a mortgage grows twice a year, and a renewal and a statement come back as typed", async () => {
    const me = await person();
    const loanOnHome = loan({
      principal: 400_000, down: 100_000, annualRate: 5, months: 300, perYear: 26,
      events: [{ kind: "owed", on: "2022-01-31", amount: 390_000 }, { kind: "payment", on: "2025-03-14", amount: 1200, perYear: 26 }, { kind: "rate", on: "2025-03-15", amount: 4 }],
    });
    await save(me, { ...car(), kind: "property", name: "House", boughtOn: "2020-03-15", price: 500_000, worthNow: null, loan: loanOnHome });
    expect((await on(me, "2022-01-31")).find(({ group }) => group === "debts")!.value).toBe(-390_000);
    expect(((await readBack(me, TODAY, "House")) as PastThing).loan).toEqual(loanOnHome);
    const [{ payment }] = await database.asUser(me, (db) => db.query<{ payment: number }>("select payment::float8 from loan_payments order by starts_on limit 1"));
    expect(payment).toBe(regularPayment({ principal: 400_000, annualRate: 5, compoundsPerYear: 2, perYear: 26, months: 300 }));
  });

  test("something sold stops counting that day", async () => {
    const me = await person();
    await save(me, car({ loan: null, worthNow: null, sold: { on: "2025-06-01", price: 55_000 } }));
    expect(await total(me, "2025-05-31")).toBeGreaterThan(54_000);
    expect(await on(me, "2025-06-01")).toEqual([]);
    await expect(save(me, car({ sold: { on: "2020-01-01", price: 1 } }))).rejects.toThrow("bought before it’s sold");
  });

  test("a car the app already has gets its past, and keeps its value today", async () => {
    const me = await person();
    const plan = createDefaultPlan();
    plan.settings.assets = [{ id: "0b7e3f7e-0000-4000-8000-000000000001", label: "Hatch", kind: "vehicle", value: 9000 }];
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan: plan }, { revision: 0, today: TODAY }));
    const known = (await readBack(me, TODAY, "Hatch")) as PastThing;
    expect(known).toMatchObject({ name: "Hatch", worthNow: 9000, loan: null });
    await save(me, { ...known, boughtOn: "2021-01-01", price: 20_000 });
    expect([await total(me, "2020-12-31"), await total(me, "2021-01-01"), await total(me, TODAY)]).toEqual([0, 20_000, 9000]);
  });

  test("a loan from a bank feed gets the years before it, and what the bank said stands", async () => {
    const me = await person();
    await writeBatch(database, me, {
      source: "test", accounts: [{ id: "a", name: "Bank loan", kind: "loan" }],
      balances: [{ account: "a", asset: currency("CAD"), on: "2026-06-30", units: -4000 }, { account: "a", asset: currency("CAD"), on: TODAY, units: -3000 }],
      transactions: [{ id: "1", account: "a", asset: currency("CAD"), on: "2026-08-01", units: 900, kind: "transfer", label: "Payment" }],
    });
    const known = (await readBack(me, TODAY, "Bank loan")) as Extract<Past, { type: "loan" }>;
    await save(me, { ...known, startedOn: "2024-01-01", loan: loan({ principal: 20_000, down: null, annualRate: 0, months: null, payment: 500 }) });
    expect([await total(me, "2024-01-01"), await total(me, "2024-03-01"), await total(me, "2026-06-30"), await total(me, "2026-08-01"), await total(me, TODAY)])
      .toEqual([-20_000, -19_000, -4000, -2600, -3000]);
    const row = (await on(me, TODAY))[0];
    await removePast(database, me, row, TODAY);
    expect([await on(me, "2024-03-01"), await total(me, TODAY)]).toEqual([[], -3000]);
  });
});

const shares = (rest: Partial<PastShares> = {}): PastShares => ({
  type: "shares", kind: "stock", symbol: "ZZQ", name: "Zed", account: "TFSA", currency: "CAD", priceNow: 40,
  trades: [{ on: "2020-01-01", units: 10, price: 10 }, { on: "2022-01-01", units: 10, price: 20 }, { on: "2024-01-01", units: -15, price: 30 }], ...rest,
});

describe("shares and coins", () => {
  test("bought and sold, at what was paid and in between, without telling anyone else", async () => {
    const me = await person();
    await save(me, shares());
    expect([await total(me, "2019-12-31"), await total(me, "2020-01-01"), await total(me, "2022-01-01"), await total(me, "2024-01-01"), await total(me, TODAY)])
      .toEqual([0, 100, 400, 150, 200]);
    const between = await total(me, "2021-01-01");
    expect(between).toBeGreaterThan(130);
    expect(between).toBeLessThan(150);
    expect(await database.asSystem((db) => db.query("select 1 from prices p join assets a on a.id = p.asset_id where a.symbol = 'ZZQ'"))).toEqual([]);
    expect(await database.asUser(await person(), (db) => db.query("select 1 from own_prices"))).toEqual([]);
    // Reading it back leaves out today's price: it's from another day by then.
    const back = (await readBack(me, TODAY, "TFSA")) as PastShares;
    expect(back.trades).toEqual(shares().trades);
    await expect(save(me, { ...back, trades: [{ on: "2020-01-01", units: 1, price: 1 }, { on: "2020-01-02", units: -2, price: 1 }] })).rejects.toThrow("sells more ZZQ");
    expect(await total(me, TODAY)).toBe(200);
  });

  test("selling the last of it leaves nothing behind today", async () => {
    const me = await person();
    await save(me, shares({ trades: [{ on: "2020-01-01", units: 10, price: 10 }, { on: "2022-01-01", units: -10, price: 20 }], priceNow: null }));
    expect(await total(me, "2021-12-31")).toBeGreaterThan(190);
    expect(await on(me, "2022-01-01")).toEqual([]);
    expect((await database.asUser(me, getMoments)).map(({ label }) => label)).toEqual(["Sold 10 ZZQ"]);
    // More of it in the same place joins it.
    await save(me, shares({ trades: [{ on: "2023-01-01", units: 2, price: 25 }], priceNow: null }));
    expect(await database.asUser(me, (db) => db.query("select name, closed_on from accounts"))).toEqual([{ name: "TFSA", closed_on: null }]);
    expect(await total(me, "2023-01-01")).toBe(50);
  });

  test("coins paid for in Canadian dollars, and a market's price beats a typed one", async () => {
    const me = await person();
    await save(me, shares({ kind: "crypto", symbol: "ETH", name: "", account: "", trades: [{ on: "2021-01-01", units: 2, price: 1000 }], priceNow: null }));
    expect(await on(me, TODAY)).toMatchObject([{ asset: "Ethereum", units: 2, price: 800, quote: "USD", value: 2000, group: "crypto" }]);
    await database.asSystem((db) => db.query("insert into prices (asset_id, on_date, price, source) select id, '2025-01-01', 1600, 'market' from assets where symbol = 'ETH'"));
    expect(await total(me, "2025-01-01")).toBe(4000);
  });

  test("a held share's price is asked for again when it's old, and an unknown ticker is left alone", async () => {
    const me = await person();
    await save(me, shares({ symbol: "KNWN", currency: "USD", trades: [{ on: "2024-01-01", units: 1, price: 10 }], priceNow: null }));
    await save(me, shares({ symbol: "NOPE", currency: "USD", trades: [{ on: "2024-01-01", units: 1, price: 10 }], priceNow: null }));
    const asked: string[] = [];
    const market: StockMarket = {
      name: "fake", credit: { name: "Fake", url: "https://example.com" },
      quote: async (ticker) => { asked.push(ticker); return ticker === "KNWN" ? { id: "1", name: "Known", isFund: false, price: 50 } : null; },
    };
    expect(await refreshHeldStocks(database, market, TODAY, me)).toBe(2);
    expect(await refreshHeldStocks(database, market, TODAY, me)).toBe(0);
    expect(asked.sort()).toEqual(["KNWN", "NOPE"]);
    expect((await on(me, TODAY)).find(({ symbol }) => symbol === "KNWN")!.price).toBe(50);
  });
});

test("everything Rewind shows comes at once, and agrees with asking day by day", async () => {
  const me = await person();
  await addSample(database, TODAY, me);
  await save(me, shares({ symbol: "MORE", trades: [{ on: "2019-01-01", units: 3, price: 10 }, { on: "2020-01-01", units: -3, price: 10 }, { on: "2023-01-01", units: 4, price: 10 }] }));
  const { days, holdings } = await createMoneySource(database, me, TODAY).rewind();
  expect(days.length).toBeLessThanOrEqual(521);
  expect(days.at(-1)).toBe(TODAY);
  const points = toPoints(days, holdings);
  const history = await database.asUser(me, (db) => getWorthHistory(db, days[0], TODAY, 8));
  expect(points.map((point) => point.on)).toEqual(history.map((point) => point.on));
  points.forEach((point, index) => expect(point.total).toBeCloseTo(history[index].total, 1));
  for (const step of [0, 100, 260, days.length - 1]) {
    const asked = await on(me, days[step]);
    const shown = holdingsAt(holdings, step);
    const sort = <Row extends { accountId: string; assetId: string }>(rows: Row[]) => [...rows].sort((a, b) => (a.accountId + a.assetId).localeCompare(b.accountId + b.assetId));
    expect(sort(shown)).toEqual(sort(asked.map((row) => ({ ...row, ...(row.assetKind === "currency" ? { units: 0, price: null } : {}) }))));
  }
  expect(addMonthsTo("2024-01-31", 1)).toBe("2024-02-29");
}, 30_000);

describe("everything there is a past for", () => {
  test("names what was sold or paid off too, a car's loan with the car, and nobody else's", async () => {
    const me = await person();
    const loan = (events: PastLoan["events"]): PastLoan => ({ isLine: false, principal: 10_000, down: null, annualRate: 0, months: 100, payment: null, perYear: 12, events });
    await save(me, { type: "thing", kind: "vehicle", name: "Van", boughtOn: "2026-06-10", price: 20_000, worthNow: 18_000, sold: null, loan: loan([]) });
    await save(me, { type: "loan", name: "Old loan", startedOn: "2020-01-10", loan: loan([{ kind: "payoff", on: "2021-01-10" }]) });
    await save(me, { type: "shares", kind: "stock", symbol: "LISTED", name: "", account: "TFSA", currency: "USD", priceNow: null, trades: [{ on: "2024-01-02", units: 3, price: 10 }] });
    const list = await database.asUser(me, (db) => listPast(db, TODAY));
    expect(list.map(({ name, hasPast, isFed }) => [name, hasPast, isFed]).sort()).toEqual([["Old loan", true, false], ["TFSA", true, false], ["Van", true, false]]);
    expect(list.find(({ name }) => name === "Van")).toMatchObject({ value: 18_000, owedOnIt: 9_400 });
    expect(list.find(({ name }) => name === "Old loan")).toMatchObject({ closedOn: "2021-01-10", value: 0 });
    expect(await database.asUser(await person(), (db) => listPast(db, TODAY))).toEqual([]);
  });
});

describe("one record for the plan, Future and Rewind", () => {
  const CAR = "0b7e3f7e-0000-4000-8000-000000000011";
  const LOAN = "0b7e3f7e-0000-4000-8000-000000000012";
  const LINE = "0b7e3f7e-0000-4000-8000-000000000013";
  const list = (me: string) => database.asUser(me, (db) => listPast(db, TODAY));
  const planOf = async (me: string) => (await database.asUser(me, (db, space) => loadState(db, space)))!;
  const store = (me: string, currentPlan: BudgetPlan, revision: number) =>
    database.asUser(me, (db, space) => saveState(db, space, { currentPlan }, { revision, today: TODAY }));
  const refOf = async (me: string, name: string) => {
    const { accountId, assetId } = (await list(me)).find((listing) => listing.name === name)!;
    return { accountId, assetId };
  };
  const readOne = async (me: string, name: string) => {
    const ref = await refOf(me, name);
    return database.asUser(me, (db) => readPast(db, ref));
  };
  const feed = (me: string, on: string, accounts: { id: string; name: string; kind: "vehicle" | "loan"; units: number }[]) =>
    writeBatch(database, me, {
      source: "test", accounts: accounts.map(({ id, name, kind }) => ({ id, name, kind })),
      balances: accounts.map(({ id, units }) => ({ account: id, asset: currency("CAD"), on, units })), transactions: [],
    }).then(() => database.asUser(me, (db) => refreshEstimates(db, TODAY)));
  /** A plan as somebody typed it: a car, its loan, and a payment that's just a line. */
  const typed = (rest: Partial<BudgetPlan["budgetItems"][number]> = {}) => {
    const plan = createDefaultPlan();
    const [{ id: categoryId }] = plan.categories;
    plan.settings.assets = [{ id: CAR, label: "Hatch", kind: "vehicle", value: 9000 }];
    plan.budgetItems = [
      { id: LOAN, label: "Hatch loan", amount: 0, categoryId: null, sortOrder: 0, debt: { balance: 4000, annualRate: 0 }, ...rest },
      { id: LINE, label: "Car payment", amount: 520, categoryId, sortOrder: 1 },
    ];
    return { plan, categoryId };
  };
  const hatchLoan = (events: PastLoan["events"] = []) => loan({ principal: 24_000, down: 6000, annualRate: 0, months: 48, events });

  test("a loan that's in the plan becomes the car's, with its balance, and the line that pays it", async () => {
    const me = await person();
    const { plan, categoryId } = typed();
    await store(me, plan, 0);
    const bare = (await readOne(me, "Hatch loan")) as Extract<Past, { type: "loan" }>;
    expect(bare.loan.events).toEqual([{ kind: "owed", on: TODAY, amount: 4000 }]);
    const known = (await readOne(me, "Hatch")) as PastThing;
    await save(me, { ...known, boughtOn: "2023-06-10", price: 30_000, loan: hatchLoan(bare.loan.events), loanAccountId: LOAN, plan: { itemId: LINE } });

    const { currentPlan } = await planOf(me);
    expect(currentPlan.settings.assets).toMatchObject([{ id: CAR, value: 9000 }]);
    expect(currentPlan.budgetItems).toMatchObject([{ id: LOAN, label: "Hatch loan", amount: 520, categoryId, debt: { balance: 4000 } }]);
    expect([await total(me, "2023-06-10"), await total(me, TODAY)]).toEqual([6000, 5000]);
    expect(await list(me)).toMatchObject([{ name: "Hatch", appId: CAR, loanAppId: LOAN, hasPast: true }]);
    // It's this car's now, so no other can have it.
    await expect(save(me, car({ loanAccountId: LOAN }))).rejects.toThrow("already belongs");
  });

  test("a new loan puts its payment in the plan, and both keep to the same amount", async () => {
    const me = await person();
    const { plan, categoryId } = typed();
    plan.budgetItems = [];
    // Another person in here has that car
    plan.settings.assets = [];
    await store(me, plan, 0);
    const start = { type: "loan" as const, name: "Van loan", startedOn: "2025-06-10", loan: loan({ principal: 24_000, down: null, annualRate: 0, months: 48 }) };
    await save(me, { ...start, plan: { categoryId } });
    const stored = await planOf(me);
    expect(stored.currentPlan.budgetItems).toMatchObject([{ label: "Van loan", amount: 500, categoryId }]);

    // More a month in the plan is more a month for the loan, and taking that back leaves no trace.
    const change = (amount: number, { currentPlan }: typeof stored) => ({ ...currentPlan, budgetItems: [{ ...currentPlan.budgetItems[0], amount }] });
    await store(me, change(600, stored), stored.revision);
    const paid = async () => ((await readOne(me, "Van loan")) as Extract<Past, { type: "loan" }>).loan.events;
    expect(await paid()).toEqual([{ kind: "payment", on: TODAY, amount: 600, perYear: 12 }]);
    const again = await planOf(me);
    await store(me, change(500, again), again.revision);
    expect(await paid()).toEqual([]);

    // And the other way around.
    const known = (await readOne(me, "Van loan")) as Extract<Past, { type: "loan" }>;
    await save(me, { ...known, loan: { ...known.loan, months: 60 } });
    expect((await planOf(me)).currentPlan.budgetItems).toMatchObject([{ amount: 400 }]);
  });

  test("a car from Lunch Money gets a past, follows its source, and can go back", async () => {
    const me = await person();
    await feed(me, "2026-10-31", [{ id: "c", name: "Civic", kind: "vehicle", units: 21_000 }]);
    const known = (await readOne(me, "Civic")) as PastThing;
    expect(known).toMatchObject({ kind: "vehicle", boughtOn: "", price: 0 });
    await save(me, { ...known, boughtOn: "2022-01-10", price: 34_000, loan: loan({ principal: 30_000, down: 4000, events: [{ kind: "payoff", on: "2023-07-01" }] }) });
    expect([await total(me, "2022-01-09"), await total(me, "2022-01-10"), await total(me, "2026-10-31")]).toEqual([0, 4000, 21_000]);

    await feed(me, TODAY, [{ id: "c", name: "Civic", kind: "vehicle", units: 20_000 }]);
    expect(await on(me, TODAY)).toMatchObject([{ account: "Civic", assetKind: "vehicle", units: 1, value: 20_000 }]);
    expect(await list(me)).toMatchObject([{ name: "Civic", isFed: true, hasPast: true }]);

    await removePast(database, me, await refOf(me, "Civic"), TODAY);
    expect(await on(me, "2022-06-01")).toEqual([]);
    expect(await on(me, TODAY)).toMatchObject([{ account: "Civic", assetKind: "currency", value: 20_000 }]);
    expect(await total(me, "2026-10-31")).toBe(21_000);
  });

  test("the same car and loan entered twice become one, and the one that's kept up to date stays", async () => {
    const me = await person();
    await feed(me, TODAY, [{ id: "c", name: "Civic", kind: "vehicle", units: 20_000 }, { id: "l", name: "Bank loan", kind: "loan", units: -9000 }]);
    await save(me, car({ name: "My Civic", price: 34_000, worthNow: 22_000, boughtOn: "2024-01-10", loan: loan({ principal: 24_000, down: 10_000, annualRate: 0, months: 48 }) }));
    await save(me, { type: "loan", name: "Loan again", startedOn: "2024-01-10", loan: loan({ principal: 24_000, down: null, annualRate: 0, months: 48 }) });
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan: createDefaultPlan() }, { revision: 0, today: TODAY }));
    expect(await total(me, TODAY)).toBeLessThan(20_000 + 22_000 - 9000);

    const join = (from: { accountId: string; assetId: string }, into: { accountId: string; assetId: string }) => joinPast(database, me, { from, into }, TODAY);
    await join(await refOf(me, "Loan again"), await refOf(me, "Bank loan"));
    await join(await refOf(me, "My Civic"), await refOf(me, "Civic"));
    const civic = (await readOne(me, "Civic")) as PastThing;
    expect(civic).toMatchObject({ name: "Civic", price: 34_000, boughtOn: "2024-01-10", loan: { principal: 24_000 } });
    expect((await on(me, TODAY)).map(({ account, value }) => [account, value]).sort()).toEqual([["Bank loan", -9000], ["Civic", 20_000], ["My Civic loan", expect.any(Number)]]);

    // The loan that came with the car is the bank's too.
    await save(me, { ...civic, loanAccountId: (await refOf(me, "Bank loan")).accountId });
    expect((await on(me, TODAY)).map(({ account, value }) => [account, value]).sort()).toEqual([["Bank loan", -9000], ["Civic", 20_000]]);
    expect(await total(me, "2024-01-10")).toBe(10_000);
    await expect(join(await refOf(me, "Civic"), await refOf(me, "Civic"))).rejects.toThrow("can’t be joined");

    // Typed by hand before, and nobody said more about it.
    const { currentPlan, revision } = await planOf(me);
    const second = { id: crypto.randomUUID(), label: "Bank loan by hand", amount: 300, categoryId: currentPlan.categories[0].id, sortOrder: 9, debt: { balance: 8800, annualRate: 0 } };
    await store(me, { ...currentPlan, budgetItems: [...currentPlan.budgetItems, second] }, revision);
    await feed(me, TODAY, [{ id: "l2", name: "Other loan", kind: "loan", units: -100 }]);
    await join(await refOf(me, "Bank loan by hand"), await refOf(me, "Other loan"));
    expect((await planOf(me)).currentPlan.budgetItems.filter(({ debt }) => debt).map(({ label, amount }) => [label, amount]).sort()).toEqual([["Bank loan", 0], ["Other loan", 300]]);
  });
});
