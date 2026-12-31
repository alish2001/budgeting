import { beforeAll, describe, expect, test } from "bun:test";
import type { Database, Db } from "@/backend/db";
import { createInPage } from "@/backend/in-page";
import { currency, type ImportBatch } from "@/backend/imports/batch";
import { readLunchMoneyData, type LunchMoneyData } from "@/backend/imports/lunch-money";
import { findAssets, saveRecords, writeBatch } from "@/backend/imports/write";
import { migrate } from "@/backend/migrations";
import { addPerson } from "@/backend/people";
import { hasMovedOn, loadPurchasePage, loadState, RevisionConflict, saveState, type AppState } from "@/backend/plan-store";
import { toUuid } from "@/backend/ids";
import { bankOfCanada, refreshMarketPrices } from "@/backend/prices/market";
import { pricesBetween, refreshEstimates } from "@/backend/prices/estimates";
import { getHoldings, getSpendingByTag, getWorthHistory } from "@/backend/queries";
import { savePast } from "@/backend/past";
import { addSample, SAMPLE_USER } from "@/backend/sample";
import { normalizePlan } from "@/lib/budget-normalize";
import { planFromSerialized } from "@/lib/budget-plan";
import { loanPayment } from "@/lib/loan";
import { loanBalancesSince } from "@/lib/loan-history";
import { SAMPLE_PLAN } from "@/lib/sample-plan";

let database: Database;
let people = 0;
const TODAY = new Date().toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.parse(TODAY) - days * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  database = await createInPage();
  await migrate(database);
  await findAssets(database, [currency("CAD"), currency("USD")]);
}, 30_000);

/** A new person with nothing, so tests don't see each other. */
async function person(): Promise<string> {
  people += 1;
  const id = `00000000-0000-4000-8000-${String(people).padStart(12, "0")}`;
  await addPerson(database, id);
  return id;
}

async function setPrice(symbol: string, on: string, price: number) {
  await database.asSystem((db) =>
    db.query(
      `insert into prices (asset_id, on_date, price, source) select id, $2, $3, 'test' from assets where symbol = $1 and owner_id is null
       on conflict (asset_id, on_date) do update set price = excluded.price`, [symbol, on, price]));
}

const batch = (rest: Partial<ImportBatch>): ImportBatch => ({
  source: "test", accounts: [{ id: "a", name: "Chequing", kind: "chequing" }], balances: [], transactions: [], ...rest,
});
const line = (id: string, on: string, units: number, rest: object = {}): ImportBatch["transactions"][number] => ({
  id, account: "a", asset: currency("CAD"), on, units, kind: "spending", label: `Shop ${id}`, ...rest,
});
const unitsOn = async (db: Db, days: string[]) =>
  Promise.all(days.map(async (day) => (await getHoldings(db, day)).reduce((sum, row) => sum + row.units, 0)));

describe("history", () => {
  test("one balance from today becomes a past, by undoing each transaction", async () => {
    const me = await person();
    await setPrice("CAD", "2000-01-01", 0.75);
    await writeBatch(database, me, batch({
      balances: [{ account: "a", asset: currency("CAD"), on: TODAY, units: 1000 }],
      transactions: [line("1", daysAgo(30), 500, { kind: "income" }), line("2", daysAgo(10), -200)],
    }));
    await database.asUser(me, async (db) => {
      expect(await unitsOn(db, [daysAgo(31), daysAgo(30), daysAgo(11), daysAgo(10), TODAY])).toEqual([0, 1200, 1200, 1000, 1000]);
      // Knowing when it opened fills in what came before the first record.
      await db.query("update accounts set opened_on = $1", [daysAgo(60)]);
      expect(await unitsOn(db, [daysAgo(61), daysAgo(60), daysAgo(31), daysAgo(30)])).toEqual([0, 700, 700, 1200]);
    });
  });

  test("a recorded balance sets the running total right from that day", async () => {
    const me = await person();
    await writeBatch(database, me, batch({
      balances: [
        { account: "a", asset: currency("CAD"), on: daysAgo(20), units: 100 },
        { account: "a", asset: currency("CAD"), on: daysAgo(5), units: 60 },
      ],
      transactions: [line("1", daysAgo(10), -30)],
    }));
    await database.asUser(me, async (db) => {
      expect(await unitsOn(db, [daysAgo(20), daysAgo(10), daysAgo(6), daysAgo(5), TODAY])).toEqual([100, 70, 70, 60, 60]);
    });
  });

  test("every step agrees with asking about that day alone", async () => {
    const me = await person();
    await addSample(database, TODAY, me);
    await database.asUser(me, async (db) => {
      const history = await getWorthHistory(db, daysAgo(3600), TODAY, 97);
      expect(history.length).toBe(38);
      for (const point of history.filter((_, index) => index % 6 === 0)) {
        const holdings = await getHoldings(db, point.on);
        expect(holdings.reduce((sum, { value }) => sum + value, 0)).toBeCloseTo(point.total, 1);
      }
      expect(history.every(({ total }) => Number.isFinite(total))).toBe(true);
    });
  }, 30_000);

  test("the same shares in several accounts add up, in Canadian dollars", async () => {
    const me = await person();
    const shares = { kind: "stock", symbol: "TWICE", quote: "USD" } as const;
    await findAssets(database, [shares]);
    await setPrice("TWICE", daysAgo(400), 10);
    await setPrice("TWICE", daysAgo(3), 30);
    for (const day of [daysAgo(250), TODAY]) await setPrice("CAD", day, 0.75);
    await writeBatch(database, me, batch({
      accounts: [{ id: "a", name: "TFSA", kind: "brokerage" }, { id: "b", name: "RRSP", kind: "retirement" }],
      transactions: [
        line("1", daysAgo(300), 4, { asset: shares, kind: "trade", unitPrice: 10 }),
        line("2", daysAgo(200), 2.5, { asset: shares, kind: "trade", account: "b" }),
      ],
    }));
    await database.asUser(me, async (db) => {
      const now = await getHoldings(db, TODAY);
      expect(now.map(({ account, units, value }) => [account, units, value])).toEqual([["TFSA", 4, 160], ["RRSP", 2.5, 100]]);
      expect((await getHoldings(db, daysAgo(250))).map(({ value }) => value)).toEqual([53.33]);
      const [known] = await db.query<{ units: number }>("select sum(units)::float8 as units from holdings where symbol = 'TWICE'");
      expect(known.units).toBe(6.5);
    });
  });
});

describe("things that change over time", () => {
  test("a split leaves the total alone, whichever side of it something was written down", async () => {
    const me = await person();
    const shares = { kind: "stock", symbol: "SPLT", quote: "CAD" } as const;
    const ids = await findAssets(database, [shares]);
    await setPrice("SPLT", daysAgo(300), 300);
    await setPrice("SPLT", daysAgo(50), 110);
    await setPrice("CAD", "2000-01-01", 0.75);
    await database.asSystem((db) => db.query("insert into asset_splits values ($1, $2, 3)", [ids.get("stock:SPLT"), daysAgo(100)]));
    await writeBatch(database, me, batch({
      transactions: [
        line("1", daysAgo(200), 10, { asset: shares, kind: "trade", unitPrice: 300 }),
        line("2", daysAgo(40), 5, { asset: shares, kind: "trade" }),
      ],
    }));
    await database.asUser(me, async (db) => {
      const at = async (days: number) => (await getHoldings(db, daysAgo(days))).map(({ units, price, value }) => [units, price, value]);
      expect(await at(101)).toEqual([[10, 300, 3000]]);
      // The last price is from before the split, and is still right.
      expect(await at(100)).toEqual([[30, 100, 3000]]);
      expect(await at(50)).toEqual([[30, 110, 3300]]);
      expect(await at(0)).toEqual([[35, 110, 3850]]);
      expect((await getWorthHistory(db, daysAgo(150), TODAY, 50)).map(({ total }) => total)).toEqual([3000, 3000, 3300, 3850]);
    });
  });

  test("a renewed mortgage changes its payment, and how often, from that day", () => {
    const history = loanBalancesSince({
      principal: 1000, startedOn: "2024-01-01", compoundsPerYear: 12, rates: [{ startsOn: "2024-01-01", annualRate: 0 }],
      payments: [
        { startsOn: "2024-01-01", amount: 100, perYear: 12 }, { startsOn: "2024-03-01", amount: 50, perYear: 12 },
        { startsOn: "2024-04-10", amount: 10, perYear: 26 },
      ],
    }, [], "2024-05-10");
    expect(history.map(({ on, value }) => [on, value])).toEqual([
      ["2024-01-01", 1000], ["2024-02-01", 900], ["2024-03-01", 850], ["2024-04-01", 800],
      ["2024-04-10", 790], ["2024-04-24", 780], ["2024-05-08", 770],
    ]);
  });
});

describe("estimates", () => {
  const terms = (payment: number) => ({
    principal: 24_000, startedOn: "2024-01-15", payments: [{ startsOn: "2024-01-15", amount: payment, perYear: 12 }], compoundsPerYear: 12,
    rates: [{ startsOn: "2024-01-15", annualRate: 6 }],
  });

  test("a loan ends when its payments say it does", () => {
    const history = loanBalancesSince(terms(loanPayment(24_000, 6, 48)), [], "2040-01-01");
    expect(history[0]).toEqual({ on: "2024-01-15", value: 24_000 });
    expect(history.length).toBeGreaterThanOrEqual(49);
    expect(history[47].value).toBeGreaterThan(500);
    expect(history[48].value).toBeLessThan(0.01);
  });

  test("a real balance takes over from the maths", () => {
    const [, second, third] = loanBalancesSince(terms(0), [{ on: "2024-02-20", value: 20_000 }], "2024-04-01");
    expect(second.value).toBe(24_120);
    expect(third.value).toBe(20_000);
  });

  test("every other week lands every 14 days, and the rate can change", () => {
    const history = loanBalancesSince(
      {
        principal: 100_000, startedOn: "2024-01-01", payments: [{ startsOn: "2024-01-01", amount: 0, perYear: 26 }], compoundsPerYear: 2,
        rates: [{ startsOn: "2024-01-01", annualRate: 4 }, { startsOn: "2024-07-01", annualRate: 0 }],
      }, [], "2024-12-31");
    expect(history[1].on).toBe("2024-01-15");
    // Half a year at 4%, compounded twice a year, is 2%.
    expect(history.at(-1)!.value).toBeCloseTo(102_000, 0);
  });

  test("a price moves smoothly between what is known, then at its usual rate", () => {
    const prices = pricesBetween([{ on: "2024-01-31", value: 100 }, { on: "2025-01-31", value: 400 }], -50, "2026-01-31");
    expect(prices[0].on).toBe("2024-02-29");
    expect(prices.find(({ on }) => on === "2024-07-31")!.value).toBeCloseTo(200, -1);
    expect(prices.at(-1)).toEqual({ on: "2026-01-31", value: expect.closeTo(200, 0) });
    expect(pricesBetween([{ on: "2024-01-31", value: 100 }], null, "2026-01-31")).toEqual([]);
  });

  test("something bought years ago brings its past with it, loan and all", async () => {
    const me = await person();
    await savePast(database, me, {
      type: "thing", kind: "vehicle", name: "Wagon", boughtOn: daysAgo(730), price: 30_000, worthNow: 20_000, sold: null,
      loan: { isLine: false, principal: 25_000, down: null, annualRate: 0, months: null, payment: 500, perYear: 12, events: [] },
    }, TODAY);
    await database.asUser(me, async (db) => {
      const [before, start, middle, now] = await Promise.all(
        [731, 730, 365, 0].map(async (days) => (await getHoldings(db, daysAgo(days))).reduce((sum, { value }) => sum + value, 0)));
      expect(before).toBe(0);
      expect(start).toBe(5000);
      expect(middle).toBeGreaterThan(4000);
      expect(middle).toBeLessThan(7000);
      expect(now).toBeGreaterThan(20_000 - 25_000 + 500 * 23 - 1);
      const counted = await db.query("select 1 from balances");
      await refreshEstimates(db, TODAY);
      expect(await db.query("select 1 from balances")).toEqual(counted);
    });
  });

  test("the central bank's rates are kept as US dollars, and one failure doesn't stop the rest", async () => {
    await database.asSystem((db) => db.query(
      `insert into price_rules (asset_id, method, provider, provider_symbol)
       select id, 'market', case symbol when 'CAD' then 'bank-of-canada' else 'down' end, 'FXUSDCAD' from assets where symbol in ('CAD', 'TWICE') on conflict do nothing`));
    const reply = { observations: [{ d: "1999-01-04", FXUSDCAD: { v: "1.25" } }, { d: "1999-01-05", FXUSDCAD: {} }] };
    const result = await refreshMarketPrices(database, [
      bankOfCanada((async () => Response.json(reply)) as unknown as typeof fetch),
      { name: "down", read: () => Promise.reject(new Error("offline")) },
    ], "2199-01-01");
    expect(result).toEqual({ added: 1, failed: ["FXUSDCAD"] });
    const [row] = await database.asSystem((db) => db.query<{ price: string }>("select price from prices where on_date = '1999-01-04'"));
    expect(Number(row.price)).toBe(0.8);
  });
});

describe("imports", () => {
  test("bringing the same thing in twice changes nothing; corrections come through", async () => {
    const me = await person();
    const first = batch({ transactions: [line("1", TODAY, -5, { category: ["Food", "Coffee"] }), line("2", TODAY, -5)] });
    expect(await writeBatch(database, me, first)).toMatchObject({ accounts: 1, added: 2, updated: 0, duplicates: 0 });
    expect(await writeBatch(database, me, first)).toMatchObject({ added: 0, updated: 0, duplicates: 0 });
    await database.asUser(me, (db) => db.query("update transactions set category_id = null where label = 'Shop 1'"));
    const fixed = batch({ transactions: [line("1", TODAY, -6, { category: ["Food", "Coffee"] })] });
    expect(await writeBatch(database, me, fixed)).toMatchObject({ added: 0, updated: 1 });
    const rows = await database.asUser(me, (db) => db.query("select units::float8, category_id from transactions order by units"));
    // How a person sorted it is theirs to keep.
    expect(rows).toEqual([{ units: -6, category_id: null }, { units: -5, category_id: null }]);
    expect(await database.asUser(me, (db) => db.query("select 1 from accounts"))).toHaveLength(1);
  });

  test("the same purchase from a second source counts once, but two coffees stay two", async () => {
    const me = await person();
    await writeBatch(database, me, batch({ transactions: [line("1", TODAY, -5)] }));
    await database.asUser(me, async (db, space) => {
      const [{ account_id }] = await db.query<{ account_id: string }>("select account_id from source_records where kind = 'account'");
      const [{ id }] = await db.query<{ id: string }>("insert into connections (space_id, source) values ($1, 'csv') returning id", [space]);
      await saveRecords(db, space, id, "account", [{ external_id: "a", account_id }]);
    });
    const file = { ...batch({ transactions: [line("x", TODAY, -5), line("y", TODAY, -5)] }), source: "csv" };
    expect(await writeBatch(database, me, file)).toMatchObject({ added: 1, duplicates: 1 });
  });

  test("what a person removed stays removed, and what the source said is kept whole", async () => {
    const me = await person();
    const both = batch({ transactions: [line("1", TODAY, -5, { raw: { id: 1, mcc: "5814" } }), line("2", TODAY, -7)] });
    await writeBatch(database, me, both);
    await database.asUser(me, (db) => db.query("delete from transactions where label = 'Shop 1'"));
    expect(await writeBatch(database, me, both)).toMatchObject({ added: 0, duplicates: 0 });
    await database.asUser(me, async (db) => {
      expect(await db.query("select label from transactions")).toEqual([{ label: "Shop 2" }]);
      expect(await db.query("select payload from source_records where external_id = '1'")).toEqual([{ payload: { id: 1, mcc: "5814" } }]);
      await db.query("delete from accounts");
    });
    expect(await writeBatch(database, me, both)).toMatchObject({ accounts: 0, added: 0 });
  });

  test("two banks through one source stay apart", async () => {
    const me = await person();
    const from = (login: string) => ({ ...batch({ transactions: [line("1", TODAY, -5)] }), login });
    expect(await writeBatch(database, me, from("bank-a"))).toMatchObject({ added: 1 });
    expect(await writeBatch(database, me, from("bank-b"))).toMatchObject({ added: 1 });
    expect(await writeBatch(database, me, from("bank-a"))).toMatchObject({ added: 0 });
    expect(await database.asUser(me, (db) => db.query("select 1 from accounts"))).toHaveLength(2);
  });

  test("one ticker on two exchanges is two companies", async () => {
    const [toronto, newYork] = [{ kind: "stock", symbol: "DUP", market: "XTSE" }, { kind: "stock", symbol: "dup", market: "XNYS" }] as const;
    const ids = await findAssets(database, [toronto, newYork]);
    expect(new Set(ids.values()).size).toBe(2);
    expect(await findAssets(database, [newYork, toronto])).toEqual(ids);
  });

  test("Lunch Money's accounts, history and purchases", async () => {
    const me = await person();
    const data: LunchMoneyData = {
      me: { primary_currency: "cad" },
      plaidAccounts: [
        { id: 1, name: "Visa", type: "credit", status: "active", currency: "cad", balance: "250.5000" },
        { id: 2, name: "Chequing", type: "depository", status: "active", currency: "cad", balance: "900.0000" },
      ],
      manualAccounts: [{ id: 3, name: "Student LOC", type: "credit", status: "active", currency: "cad", balance: "4000" }],
      cryptoManual: [{ id: 4, name: "Test coin", symbol: "tstc", balance: "1.250000000000000001" }],
      cryptoSynced: [],
      categories: [
        { id: 10, name: "Food", is_group: true, children: [{ id: 11, name: "Restaurants" }] },
        { id: 12, name: "Card payments", exclude_from_totals: true },
      ],
      transactions: [
        { id: 100, date: daysAgo(3), amount: "40.0000", currency: "cad", payee: "Diner", category_id: 11, plaid_account_id: 1 },
        { id: 101, date: daysAgo(2), amount: "-100.0000", currency: "cad", payee: "Payment", category_id: 12, plaid_account_id: 1 },
        { id: 102, date: daysAgo(1), amount: "9.0000", currency: "cad", payee: "Pending", is_pending: true, plaid_account_id: 1 },
        { id: 103, date: daysAgo(1), amount: "12.0000", currency: "cad", payee: "Cash thing" },
      ],
      balanceHistory: [
        { source: { type: "plaid", plaid_account_id: 2 }, balances: [{ type: "historical", month: "2020-02", balance: "700.0000", currency: "cad" }] },
        { source: { type: "crypto_manual", crypto_manual_id: 4, symbol: "tstc" }, balances: [{ type: "historical", month: "2020-02", balance: "5", currency: "cad", crypto_balance: "0.5" }] },
        {
          source: { type: "deleted", deleted_account_id: 9, name: "Old savings", display_name: "Old savings", account_type: "cash", symbol: null },
          balances: [{ type: "historical", month: "2020-02", balance: "300.0000", currency: "cad" }],
        },
      ],
    };
    await setPrice("CAD", "2000-01-01", 0.75);
    await writeBatch(database, me, readLunchMoneyData(data, TODAY));
    await database.asUser(me, async (db) => {
      const units = async (day: string) =>
        Object.fromEntries((await getHoldings(db, day)).map(({ account, units: held }) => [account, held]));
      expect(await units(TODAY)).toEqual({ Visa: -250.5, Chequing: 900, "Student LOC": -4000, "Test coin": 1.25 });
      expect(await units("2020-02-29")).toEqual({ Chequing: 700, "Test coin": 0.5, "Old savings": 300 });
      expect(await units("2020-04-01")).toEqual({ Chequing: 700, "Test coin": 0.5 });
      const kinds = await db.query<{ name: string; kind: string }>("select name, kind from accounts order by name");
      expect(Object.fromEntries(kinds.map(({ name, kind }) => [name, kind]))).toMatchObject({ Visa: "credit_card", "Student LOC": "line_of_credit" });
      expect(await db.query("select label, amount::float8, category from spending order by amount")).toEqual([
        { label: "Cash thing", amount: 12, category: null }, { label: "Diner", amount: 40, category: "Food > Restaurants" },
      ]);
    });
  });
});

const spaceOf = (person: string) => database.asUser(person, async (_, space) => space);

describe("privacy", () => {
  test("nobody sees or changes anyone else's rows, even without a where", async () => {
    const [mine, theirs] = [await person(), await person()];
    await writeBatch(database, theirs, batch({ transactions: [line("1", TODAY, -5)] }));
    await savePast(database, theirs, {
      type: "thing", kind: "property", name: "Secret cabin", boughtOn: "2020-01-01", price: 1, worthNow: null, sold: null,
      loan: { isLine: false, principal: 1, down: 0, annualRate: 1, months: 12, payment: null, perYear: 12, events: [{ kind: "extra", on: "2020-02-02", amount: 0.1 }] },
    }, TODAY);
    await savePast(database, theirs, {
      type: "shares", kind: "stock", symbol: "HUSH", name: "", account: "", currency: "CAD", priceNow: 5, trades: [{ on: "2020-01-01", units: 1, price: 3 }],
    }, TODAY);
    await database.asUser(mine, async (db) => {
      const tables = await db.query<{ name: string }>(
        "select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid where a.attname = 'space_id' and c.relname <> 'members' and c.relkind = 'r' and c.relnamespace = 'public'::regnamespace");
      expect(tables.length).toBeGreaterThan(15);
      for (const { name } of tables) expect(await db.query(`select 1 from ${name}`)).toEqual([]);
      expect(await db.query("select 1 from assets where owner_id is not null")).toEqual([]);
      expect(await db.query("select 1 from prices p where not exists (select 1 from assets a where a.id = p.asset_id)")).toEqual([]);
      expect(await db.query("select 1 from spending")).toEqual([]);
    });
    const attempt = (sql: string, params: unknown[]) => database.asUser(mine, (db) => db.query(sql, params));
    await expect(attempt("insert into accounts (space_id, name, kind) values ($1, 'x', 'other')", [await spaceOf(theirs)])).rejects.toThrow("row-level security");
    await expect(attempt("insert into prices (asset_id, on_date, price, source) select id, current_date, 1, 'x' from assets where symbol = $1", ["CAD"])).rejects.toThrow("row-level security");
    // Pointing at an account that isn't yours fails, even knowing its id. The loan's own rate starts in 2020, so this one is for a day without any.
    const [{ id }] = await database.asUser(theirs, (db) => db.query<{ id: string }>("select account_id as id from account_rates limit 1"));
    await expect(attempt("insert into account_rates (space_id, account_id, starts_on, annual_rate) values ($1, $2, '2019-01-01', 1)", [await spaceOf(mine), id])).rejects.toThrow("foreign key");
  });

  test("every table is behind row-level security", async () => {
    const open = await database.asSystem((db) => db.query(
      `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity
         and has_table_privilege('oversight_app', oid, 'select') order by relname`));
    // The same for everybody, and nothing about anyone.
    expect(open).toEqual([{ relname: "asset_codes" }, { relname: "products" }]);
    const unprotected = await database.asSystem((db) => db.query(
      `select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'space_id'
       where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and not c.relrowsecurity`));
    expect(unprotected).toEqual([]);
  });

  test("a shared space is seen by its members, and nobody can let themselves in", async () => {
    const [owner, partner, stranger] = [await person(), await person(), await person()];
    await writeBatch(database, owner, batch({ transactions: [line("1", TODAY, -5)] }));
    const shared = await spaceOf(owner);
    const count = async (who: string, space?: string) =>
      (await database.asUser(who, (db) => db.query("select 1 from transactions"), space)).length;
    const join = "insert into members (space_id, user_id) values ($1, $2)";
    await expect(database.asUser(stranger, (db) => db.query(join, [shared, stranger]))).rejects.toThrow("permission denied");
    await database.asSystem((db) => db.query(join, [shared, partner]));
    expect([await count(owner), await count(partner), await count(partner, shared)]).toEqual([1, 0, 1]);
    await expect(count(stranger, shared)).rejects.toThrow("Not a member");
  });

  test("without saying who's asking, there is nothing to see", async () => {
    await database.asSystem(async (db) => {
      await db.query("select set_config('role', 'oversight_app', true)");
      expect(await db.query("select 1 from transactions")).toEqual([]);
      expect(await db.query("select 1 from holdings_on()")).toEqual([]);
    });
  });
});

describe("the app's state", () => {
  const plan = () => {
    const made = planFromSerialized(SAMPLE_PLAN);
    const at = (label: string) => made.budgetItems.find((item) => item.label === label)!;
    made.budgetItems.push(
      { id: crypto.randomUUID(), label: "Car loan", amount: 400, categoryId: at("Rent").categoryId, sortOrder: 20, debt: { balance: 9000, annualRate: 5.5 } },
      { id: crypto.randomUUID(), label: "Visa", amount: 0, categoryId: null, sortOrder: 21, debt: { balance: 310.25, annualRate: 0, repayment: { kind: "statement", isAssumed: true } } },
      { id: "lunchmoney-plaid:7", label: "Imported card", amount: 0, categoryId: null, sortOrder: 22, debt: { balance: 55, annualRate: 0 } },
    );
    made.settings.assets = [
      { id: "lunchmoney-manual:12", label: "Chequing", kind: "cash", value: 2500 },
      { id: crypto.randomUUID(), label: "TFSA", kind: "invested", value: 18_000.55, annualRate: 6 },
      { id: crypto.randomUUID(), label: "Condo", kind: "home", value: 510_000, annualRate: 2 },
      { id: crypto.randomUUID(), label: "Guitar", kind: "other", value: 900 },
    ];
    made.settings.annualInflation = 2.5;
    made.scenarios = [{ id: crypto.randomUUID(), kind: "cash", label: "Raise", startMonth: "2027-03", amount: 300, repeats: "monthly" }];
    return normalizePlan(JSON.parse(JSON.stringify(made)))!;
  };
  const state = (): AppState => {
    const currentPlan = plan();
    const groceries = currentPlan.budgetItems.find(({ label }) => label === "Groceries")!;
    const wants = currentPlan.categories.find(({ name }) => name === "Wants")!;
    const gone = crypto.randomUUID();
    return {
      currentPlan,
      savedBudgets: [{ id: "sb1", name: "Old", createdAt: "2026-01-02T03:04:05.000Z", lastModifiedAt: "2026-01-03T00:00:00.000Z", data: SAMPLE_PLAN }],
      spending: {
        transactions: [
          { id: crypto.randomUUID(), date: "2026-11-01", label: "Market", amount: 54.2, target: groceries.id },
          { id: crypto.randomUUID(), date: "2026-11-02", label: "Refund", amount: -10, target: wants.id },
          { id: crypto.randomUUID(), date: "2026-11-03", label: "Card payment", amount: 300, target: "skip" },
          { id: crypto.randomUUID(), date: "2026-11-04", label: "Mystery", amount: 5 },
          { id: crypto.randomUUID(), date: "2026-11-05", label: "From an old plan", amount: 7, target: gone },
          { id: "lunchmoney:99", date: "2026-11-06", label: "Bakery", amount: 8, target: groceries.id, category: "Food › Groceries" },
        ],
        rules: { market: groceries.id, "card payment": "skip" },
        names: { [groceries.id]: ["Needs", "Groceries"], [wants.id]: ["Wants"], [gone]: ["Treats", "Cake"] },
      },
    };
  };
  /** What the app would have after reading it back. */
  const read = async (me: string) => {
    const stored = (await database.asUser(me, loadState))!;
    return { ...stored, currentPlan: normalizePlan(JSON.parse(JSON.stringify(stored.currentPlan)))! };
  };
  test("a partial save removes only named purchases, keeps rules and rejects stale revisions", async () => {
    const me = await person();
    const initial = state();
    const options = { today: TODAY, revision: 0 };
    const revision = await database.asUser(me, (db, space) => saveState(db, space, initial, options));
    const [one, two] = initial.spending.transactions;
    const change = () => database.asUser(me, (db, space) => saveState(db, space, {
      spending: { transactions: [{ ...one, amount: 71 }], rules: {}, names: {} },
      deletedIds: [two.id], keepRules: true,
    }, { ...options, revision }));
    await change();
    await expect(change()).rejects.toBeInstanceOf(RevisionConflict);
    const { spending } = await read(me);
    expect(spending.transactions).toHaveLength(5);
    expect(spending.transactions.find(row => row.id === one.id)?.amount).toBe(71);
    expect(spending.transactions.some(row => row.id === two.id)).toBe(false);
    expect(spending.rules).toEqual(initial.spending.rules);
  });

  test("a month extension matches the account rows without resending account metadata", async () => {
    const me = await person();
    await database.asUser(me, (db, space) => saveState(db, space, state(), { revision: 0, today: TODAY }));
    const full = await read(me);
    const page = (month: string, offset = 0) => database.asUser(me, (db, space) =>
      loadPurchasePage(db, space, { month, offset, limit: 3 }));
    const first = await page("2026-11");
    expect(first.next).toBe(3);
    const second = await page("2026-11", 3);
    expect(second.next).toBeNull();
    expect([...first.transactions, ...second.transactions]).toEqual(full.spending.transactions);
    expect({ ...first.names, ...second.names }).toEqual(full.spending.names);
    expect(Object.keys(first).sort()).toEqual(["names", "next", "transactions"]);
    expect(await page("2026-10")).toEqual({ transactions: [], names: {}, next: null });
    // Several months at once, the last one included
    expect((await page("2026-10..2026-11")).transactions).toEqual(first.transactions);
    expect((await page("2026-09..2026-10")).transactions).toEqual([]);
  });

  test("read a month in pages without changing the full account history", async () => {
    const me = await person();
    const initial = state();
    initial.spending.transactions[0].date = "2026-10-31";
    await database.asUser(me, (db, space) => saveState(db, space, initial, { revision: 0, today: TODAY }));
    const page = (offset: number) => database.asUser(me, (db, space) =>
      loadState(db, space, true, { month: "2026-11", offset, limit: 3 }));
    const first = await page(0);
    const second = await page(3);
    expect(first!.spending.transactions).toHaveLength(3);
    expect(second!.spending.transactions).toHaveLength(2);
    expect([...first!.spending.transactions, ...second!.spending.transactions].map(row => row.id))
      .toEqual(initial.spending.transactions.slice(1).map(row => row.id));
    expect((await read(me)).spending.transactions).toHaveLength(6);
  });

  const comparable = ({ currentPlan }: AppState) => {
    const { categories, budgetItems, incomeItems, settings, scenarios, name, id } = currentPlan;
    const byId = <Row extends { id: string }>(rows: Row[] = []) =>
      [...rows].sort((a, b) => a.id.localeCompare(b.id)).map((row) => ({ ...row, createdAt: 0, updatedAt: 0, isDefault: 0 }));
    return {
      id, name, scenarios, categories: byId(categories), budgetItems: byId(budgetItems), incomeItems: byId(incomeItems),
      settings: { ...settings, assets: byId(settings.assets) },
    };
  };
  const today = TODAY;

  test("comes back exactly as it was", async () => {
    const me = await person();
    const before = state();
    expect(await database.asUser(me, loadState)).toBeNull();
    await database.asUser(me, (db, space) => saveState(db, space, before, { revision: 0, today }));
    const after = await read(me);
    expect(comparable(after)).toEqual(comparable(before));
    expect(after.savedBudgets).toEqual(before.savedBudgets);
    expect(after.spending).toEqual(before.spending);
    // And again, so saving what was read changes nothing.
    await database.asUser(me, (db, space) => saveState(db, space, after, { revision: 1, today }));
    const again = await read(me);
    expect(comparable(again)).toEqual(comparable(before));
    expect(again.spending).toEqual(before.spending);
  });

  test("what an AI said about shops and purchases comes back too, with who said it", async () => {
    const me = await person();
    const before = state();
    const [market, refund] = before.spending.transactions;
    market.note = "For the party";
    before.spending.tags = {
      angles: [{ id: "need", label: "Need or want" }, { id: "trip", label: "Home or trip" }],
      shops: {
        market: { name: "Green Market", path: ["Food", "Groceries"], tags: { need: "Need" }, unsure: false },
        bakery: { name: "Bakery", path: ["Food", "Treats"], tags: { need: "Want" }, unsure: true },
        "corner shop": { name: "Corner Shop", path: ["Food"], tags: {}, unsure: false, by: "person" },
      },
      own: {
        "lunchmoney:99": { path: ["Food", "Birthday"], unsure: false, tags: { trip: "Trip" } },
        [refund.id]: { shop: "Other Shop" },
      },
    };
    const save = (spending: AppState["spending"], revision: number) =>
      database.asUser(me, (db, space) => saveState(db, space, revision === 0 ? { ...before, spending } : { spending }, { revision, today }));
    await save(before.spending, 0);
    const after = await read(me);
    expect(after.spending).toEqual(before.spending);
    // A copy of the app from before tags leaves them alone.
    const { tags, ...untagged } = after.spending;
    await save(untagged, after.revision);
    expect((await read(me)).spending.tags).toEqual(before.spending.tags);
    // A purchase that's gone takes what was said about it along.
    const fewer = { ...after.spending, transactions: after.spending.transactions.filter(({ id }) => id !== refund.id) };
    await save(fewer, after.revision + 1);
    expect(Object.keys((await read(me)).spending.tags!.own)).toEqual(["lunchmoney:99"]);
    await save({ ...fewer, tags: { angles: [], shops: {}, own: {} } }, after.revision + 2);
    expect((await read(me)).spending.tags).toBeUndefined();
    await database.asUser(me, async (db) => expect(await db.query("select id from tags")).toEqual([]));
    expect(tags).toBeDefined();
  });

  test("a second device can't overwrite what it hasn't seen", async () => {
    const me = await person();
    const { currentPlan } = state();
    const save = (revision: number) => database.asUser(me, (db, space) => saveState(db, space, { currentPlan }, { revision, today }));
    expect(await save(0)).toBe(1);
    expect(await save(1)).toBe(2);
    await expect(save(1)).rejects.toBeInstanceOf(RevisionConflict);
    await expect(save(0)).rejects.toBeInstanceOf(RevisionConflict);
  });

  test("editing, removing and undoing keep the past", async () => {
    const me = await person();
    const before = state();
    await database.asUser(me, (db, space) => saveState(db, space, before, { revision: 0, today: daysAgo(30) }));
    const edited: AppState = structuredClone(before);
    edited.currentPlan.settings.assets![0].value = 3100;
    edited.currentPlan.settings.assets = edited.currentPlan.settings.assets!.filter(({ label }) => label !== "Guitar");
    edited.currentPlan.budgetItems = edited.currentPlan.budgetItems.filter(({ label }) => label !== "Groceries" && label !== "Car loan");
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan: edited.currentPlan }, { revision: 1, today }));
    expect(comparable(await read(me))).toEqual(comparable(edited));
    // The purchase still knows it was groceries.
    const log = (await read(me)).spending;
    expect(log.names[log.transactions[0].target!]).toEqual(["Needs", "Groceries"]);
    await database.asUser(me, async (db) => {
      const worth = async (day: string) => (await getHoldings(db, day)).reduce((sum, { value }) => sum + value, 0);
      expect(await worth(daysAgo(10))).toBeCloseTo(2500 + 18_000.55 + 510_000 + 900 - 9000 - 310.25 - 55, 2);
      expect(await worth(TODAY)).toBeCloseTo(3100 + 18_000.55 + 510_000 - 310.25 - 55, 2);
    });
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan: before.currentPlan }, { revision: 2, today }));
    expect(comparable(await read(me))).toEqual(comparable(before));
  });

  test("imported accounts turn up as assets and debts, and aren't doubled or lost by saving", async () => {
    const me = await person();
    await writeBatch(database, me, batch({
      accounts: [{ id: "a", name: "Bank", kind: "chequing" }, { id: "v", name: "Visa", kind: "credit_card" }, { id: "h", name: "House", kind: "property" }],
      balances: [
        { account: "a", asset: currency("CAD"), on: TODAY, units: 800 }, { account: "v", asset: currency("CAD"), on: TODAY, units: -120 },
        { account: "h", asset: currency("CAD"), on: TODAY, units: 400_000 },
      ],
    }));
    const { currentPlan } = state();
    currentPlan.budgetItems = currentPlan.budgetItems.filter(({ debt }) => !debt);
    currentPlan.settings = { unassignedBehavior: "keep" };
    // The first save comes from an app that hasn't seen the import, and must not remove it.
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan }, { revision: 0, today }));
    const seen = await read(me);
    expect(seen.currentPlan.settings.assets!.map(({ label, value, kind }) => [label, value, kind]).sort()).toEqual([["Bank", 800, "cash"], ["House", 400_000, "home"]]);
    expect(seen.currentPlan.budgetItems.filter(({ debt }) => debt).map(({ label, debt }) => [label, debt?.balance])).toEqual([["Visa", 120]]);
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan: seen.currentPlan }, { revision: seen.revision, today }));
    expect(comparable(await read(me))).toEqual(comparable(seen));
    const worth = async () =>
      (await database.asUser(me, (db) => getHoldings(db, TODAY))).reduce((sum, { value }) => sum + value, 0);
    expect(await worth()).toBe(400_680);
    // Once the app has it, removing it there does remove it.
    seen.currentPlan.settings.assets = seen.currentPlan.settings.assets!.filter(({ label }) => label === "Bank");
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan: seen.currentPlan }, { revision: seen.revision + 1, today }));
    expect(await worth()).toBe(680);
  });

  test("opening and saving leaves the worth of a home and a car alone", async () => {
    const me = await person();
    await addSample(database, TODAY, me);
    const worth = async () => (await database.asUser(me, (db) => getHoldings(db, TODAY))).reduce((sum, { value }) => sum + value, 0);
    const before = await worth();
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan: state().currentPlan }, { revision: 0, today }));
    const added = (await worth()) - before;
    const seen = await read(me);
    await database.asUser(me, async (db, space) => {
      await saveState(db, space, { currentPlan: seen.currentPlan }, { revision: seen.revision, today });
      await refreshEstimates(db, today);
    });
    expect(await worth()).toBeCloseTo(before + added, 1);
  });

  test("a device that sends an old value back doesn't make it today's", async () => {
    const me = await person();
    await addSample(database, TODAY, me);
    const { currentPlan } = state();
    currentPlan.budgetItems = currentPlan.budgetItems.filter(({ debt }) => !debt);
    currentPlan.settings.assets = [];
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan }, { revision: 0, today }));
    const seen = await read(me);
    const save = (plan: typeof currentPlan, revision: number) => database.asUser(me, async (db, space) => {
      const saved = await saveState(db, space, { currentPlan: plan }, { revision, today });
      await refreshEstimates(db, today);
      return { revision: saved, hasMoved: await hasMovedOn(db, space, plan) };
    });
    const first = await save(seen.currentPlan, seen.revision);
    expect(first.hasMoved).toBe(false);
    const recorded = () => database.asUser(me, (db) =>
      db.query("select on_date from prices where source = 'person' union all select on_date from balances where source = 'person'"));
    // The car is worth less by now, as it would be after a while; the device still has the old figure.
    await database.asUser(me, async (db) => {
      await db.query("update prices set price = 25000 where price = 31800");
      await refreshEstimates(db, today);
    });
    const second = await save(seen.currentPlan, first.revision);
    expect(await recorded()).toEqual([]);
    expect(second.hasMoved).toBe(true);
    // Someone typing a new figure still counts.
    const car = seen.currentPlan.settings.assets!.find(({ label }) => label === "Hatchback")!;
    car.value = 9000;
    await save(seen.currentPlan, second.revision);
    expect(await recorded()).toHaveLength(1);
    expect((await read(me)).currentPlan.settings.assets!.find(({ label }) => label === "Hatchback")!.value).toBe(9000);
  });

  test("saving after an import the app hasn't seen is refused, so nothing is lost", async () => {
    const me = await person();
    const { currentPlan, spending } = state();
    const save = (revision: number, log = spending) =>
      database.asUser(me, (db, space) => saveState(db, space, { currentPlan, spending: log }, { revision, today }));
    const first = await save(0);
    await writeBatch(database, me, batch({ transactions: [line("1", TODAY, -5)] }));
    await expect(save(first)).rejects.toBeInstanceOf(RevisionConflict);
    const now = await read(me);
    expect(now.spending.transactions).toHaveLength(spending.transactions.length + 1);
    await save(now.revision, now.spending);
    expect((await read(me)).spending.transactions).toHaveLength(spending.transactions.length + 1);
  });

  test("an import from before the app's first save is kept too", async () => {
    const me = await person();
    await writeBatch(database, me, batch({ transactions: [line("1", TODAY, -5)] }));
    const { currentPlan, spending } = state();
    const save = (revision: number) => database.asUser(me, (db, space) => saveState(db, space, { currentPlan, spending }, { revision, today }));
    const first = await save(0);
    await expect(save(first)).rejects.toBeInstanceOf(RevisionConflict);
    expect((await read(me)).spending.transactions).toHaveLength(spending.transactions.length + 1);
  });

  test("importing in the app and on the server is the same purchase, also once removed and put back", async () => {
    const me = await person();
    const { currentPlan, spending } = state();
    const save = (revision: number, log = spending) =>
      database.asUser(me, (db, space) => saveState(db, space, { currentPlan, spending: log }, { revision, today }));
    await save(0);
    const server = { ...batch({ transactions: [line("99", "2026-11-06", -8, { label: "Bakery" })] }), source: "lunch-money" };
    expect(await writeBatch(database, me, server)).toMatchObject({ added: 0, duplicates: 0 });
    let revision = (await read(me)).revision;
    revision = await save(revision, { ...spending, transactions: spending.transactions.filter(({ label }) => label !== "Bakery") });
    expect(await writeBatch(database, me, server)).toMatchObject({ added: 0 });
    expect((await read(me)).spending.transactions.some(({ label }) => label === "Bakery")).toBe(false);
    await save(revision);
    expect((await read(me)).spending.transactions.find(({ label }) => label === "Bakery")?.id).toBe("lunchmoney:99");
  });

  test("it remembers who sorted a purchase, and what the plan was each month", async () => {
    const me = await person();
    const { currentPlan, spending } = state();
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan, spending }, { revision: 0, today: "2026-03-20" }));
    const later = structuredClone(currentPlan);
    const at = (label: string) => later.budgetItems.find((item) => item.label === label)!;
    const before = at("Groceries").amount;
    at("Groceries").amount = before + 50;
    later.budgetItems = later.budgetItems.filter(({ label }) => label !== "Rent");
    await database.asUser(me, (db, space) => saveState(db, space, { currentPlan: later }, { revision: 1, today: "2026-06-02" }));
    await database.asUser(me, async (db) => {
      const planned = async (day: string) =>
        Object.fromEntries((await db.query<{ label: string; amount: number }>(
          "select label, monthly_amount::float8 as amount from plan_in($1)", [day])).map(({ label, amount }) => [label, amount]));
      expect(await planned("2026-02-28")).toEqual({});
      expect((await planned("2026-05-31")).Groceries).toBe(before);
      expect((await planned("2026-05-31")).Rent).toBeGreaterThan(0);
      expect((await planned("2026-06-01")).Groceries).toBe(before + 50);
      expect((await planned("2026-06-01")).Rent).toBeUndefined();
      const sorted = await db.query<{ label: string; sorted_by: string | null }>("select label, sorted_by from transactions");
      expect(Object.fromEntries(sorted.map((row) => [row.label, row.sorted_by]))).toMatchObject({ Market: "rule", Refund: "person", Mystery: null });
    });
  });

  test("old ids always turn into the same new one", () => {
    expect(toUuid("id-abc", "me")).toBe(toUuid("id-abc", "me"));
    expect(toUuid("id-abc", "me")).not.toBe(toUuid("id-abd", "me"));
    // Two people can import from the same source without meeting.
    expect(toUuid("id-abc", "me")).not.toBe(toUuid("id-abc", "you"));
    expect(toUuid("id-abc", "me")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

test("spending opens up a level at a time and always adds up", async () => {
  await addSample(database, TODAY, SAMPLE_USER);
  await database.asUser(SAMPLE_USER, async (db) => {
    const range = { since: daysAgo(365), until: TODAY };
    const top = await getSpendingByTag(db, range);
    const food = top.find(({ name }) => name === "Food")!;
    expect(food.hasMore).toBe(true);
    const inside = await getSpendingByTag(db, { ...range, within: food.id });
    expect(inside.map(({ name }) => name).sort()).toEqual(["Coffee", "Eating out", "Groceries"]);
    expect(inside.reduce((sum, { total }) => sum + total, 0)).toBeCloseTo(food.total, 2);
  });
}, 30_000);
