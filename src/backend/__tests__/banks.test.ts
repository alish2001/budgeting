import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import type { Database } from "@/backend/db";
import { account, answerPlaid, line, madeUpBank } from "@/backend/__tests__/fake-plaid";
import { answer, FAKE_KEY, madeUpMoney, purchase } from "@/backend/__tests__/fake-lunch-money";
import { connectBank, disconnectBank, getBanks, placeAccounts, reviewBank, startLink, syncBanks, type Desk } from "@/backend/imports/banks";
import { saveKey, sync } from "@/backend/imports/connection";
import { readCategory, readPlaidSettings, sortTransaction } from "@/backend/imports/plaid";
import { createInPage } from "@/backend/in-page";
import { migrate } from "@/backend/migrations";
import { addPerson } from "@/backend/people";
import { loadState, saveState, type AppState, type StoredState } from "@/backend/plan-store";
import { startOver } from "@/backend/start-over";
import { createVault } from "@/backend/vault";
import type { Place } from "@/lib/banks";
import { createCategory, createDefaultPlan } from "@/lib/budget-plan";
import { addRows, EMPTY_SPENDING, isTransferTarget } from "@/lib/spending";

const TODAY = new Date().toISOString().slice(0, 10);
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const PICKED = { publicToken: "public", name: "TD Canada Trust", institutionId: "ins_42", accounts: [{ name: "Everyday Chequing", mask: "1234" }] };
let database: Database;
let desk: Desk;
let bank = madeUpBank();
let money = madeUpMoney();
let people = 0;
const plaidServer = Bun.serve({ port: 0, fetch: (request) => answerPlaid(bank, request) });
const moneyServer = Bun.serve({ port: 0, fetch: (request) => answer(money, request) });

beforeAll(async () => {
  process.env.LUNCH_MONEY_API = `http://localhost:${moneyServer.port}`;
  database = await createInPage();
  await migrate(database);
  desk = {
    database, vault: createVault(randomBytes(32)),
    plaid: { api: `http://localhost:${plaidServer.port}`, clientId: "a", secret: "b", isTest: true, limits: { person: Infinity, everyone: Infinity } },
  };
}, 30_000);
afterAll(async () => {
  delete process.env.LUNCH_MONEY_API;
  await Promise.all([plaidServer.stop(true), moneyServer.stop(true)]);
});
beforeEach(() => {
  bank = madeUpBank();
  money = madeUpMoney();
});

async function person(): Promise<string> {
  people += 1;
  const id = `00000000-0000-4000-a000-${String(people).padStart(12, "0")}`;
  await addPerson(database, id);
  const plan = createDefaultPlan();
  const food = createCategory(plan, "Food");
  await save(id, {
    currentPlan: { ...plan, categories: [...plan.categories, food], budgetItems: [{ id: crypto.randomUUID(), label: "Groceries", amount: 600, categoryId: food.id, sortOrder: 0 }] },
    spending: EMPTY_SPENDING, savedBudgets: [],
  }, 0);
  return id;
}
const read = (me: string) => database.asUser(me, loadState) as Promise<StoredState>;
const save = (me: string, changes: Partial<AppState>, revision: number) =>
  database.asUser(me, (db, space) => saveState(db, space, changes, { revision, today: TODAY }));
const run = (me: string, isLazy = false) => syncBanks(desk, me, TODAY, { prices: [], isLazy });
async function connect(me: string, choose: Record<string, Place> = {}, picked = PICKED) {
  const id = await connectBank(desk, me, picked);
  const review = await reviewBank(desk, me, id);
  await placeAccounts(desk, me, id, { ...Object.fromEntries(review.accounts.map((one) => [one.id, one.place])), ...choose }, TODAY);
  return { id, review };
}
const worthOf = async (me: string) => {
  const { currentPlan } = await read(me);
  return Object.fromEntries([
    ...(currentPlan.settings.assets ?? []).map(({ label, value }) => [label, value]),
    ...currentPlan.budgetItems.flatMap(({ label, debt }) => (debt ? [[label, -debt.balance]] : [])),
  ]);
};
const labels = async (me: string, label: string) => (await read(me)).spending.transactions.filter((row) => row.label === label);

test("a bank brings its balances and purchases, sorted into the plan that's there", async () => {
  const me = await person();
  const { review } = await connect(me);
  expect(review.accounts.map(({ name, value, place }) => [name, value, place])).toEqual([
    ["TD Canada Trust Everyday Chequing", 4210.55, "new"], ["TD Canada Trust Cash Back Visa", -1312.4, "new"],
  ]);
  expect(await run(me)).toBe(true);
  expect(await worthOf(me)).toMatchObject({ "TD Canada Trust Everyday Chequing": 4210.55, "TD Canada Trust Cash Back Visa": -1312.4 });

  const { currentPlan, spending } = await read(me);
  const groceries = currentPlan.budgetItems.find(({ label }) => label === "Groceries")!.id;
  const shops = spending.transactions.filter(({ label }) => label === "Loblaws");
  expect(shops).toHaveLength(60);
  expect(new Set(shops.map(({ target }) => target))).toEqual(new Set([groceries]));
  // Plaid's own list of categories never turns into the person's
  expect(currentPlan.categories.map(({ name }) => name)).toEqual(["Needs", "Wants", "Savings", "Food"]);
  // Both sides of the card payment are one move, and rent by e-transfer waits for its place
  const sides = spending.transactions.filter(({ amount }) => Math.abs(amount) === 500);
  expect(sides.every(({ target }) => isTransferTarget(target))).toBe(true);
  expect(new Set(sides.map(({ link }) => link)).size).toBe(1);
  expect(spending.transactions.find(({ amount }) => amount === 1800)!.target).toBeUndefined();
  // Not settled yet
  expect(await labels(me, "NOODLE HOUSE")).toEqual([]);

  expect(await run(me)).toBe(false);
});

test("only what's new is asked for, corrections come through and what's gone there goes here", async () => {
  const me = await person();
  await connect(me);
  await run(me);
  bank.news.push({
    added: [line("settled", "visa", 0, "NOODLE HOUSE", 32.5, "FOOD_AND_DRINK_RESTAURANT")],
    modified: [line("g0", "visa", 1, "LOBLAWS 1029", 70, "FOOD_AND_DRINK_GROCERIES", { merchant_name: "Loblaws" })],
    removed: [{ transaction_id: "waiting" }, { transaction_id: "g1" }],
  });
  bank.asked = [];
  expect(await run(me)).toBe(true);
  expect(bank.asked.filter((path) => path === "/transactions/sync")).toHaveLength(1);
  const shops = await labels(me, "Loblaws");
  expect(shops).toHaveLength(59);
  expect(shops.find(({ date }) => date === ago(1))!.amount).toBe(70);
  expect((await labels(me, "NOODLE HOUSE"))[0].amount).toBe(32.5);
  // Just read, so opening the page again asks nothing
  bank.asked = [];
  expect(await run(me, true)).toBe(false);
  expect(bank.asked).toEqual([]);
});

test("the past arrives later, and the page knows to ask again", async () => {
  const me = await person();
  bank.status = "NOT_READY";
  await connect(me);
  await run(me);
  expect((await getBanks(desk, me)).banks[0]).toMatchObject({ isCatchingUp: true, isWaiting: false });
  expect((await worthOf(me))["TD Canada Trust Everyday Chequing"]).toBe(4210.55);
  bank.status = "HISTORICAL_UPDATE_COMPLETE";
  expect(await run(me, true)).toBe(true);
  expect((await getBanks(desk, me)).banks[0].isCatchingUp).toBe(false);
});

describe("beside Lunch Money", () => {
  const lunchMoney = (me: string) => sync(database, me, desk.vault, TODAY, []);
  const show = async (me: string) => (await read(me)).spending.transactions.map(({ label, amount }) => `${label} ${amount}`).sort();
  const visa = (id: string, ago: number, name: string, amount: number) => line(id, "visa", ago, name, amount, "GENERAL_MERCHANDISE_SUPERSTORES");
  async function setUp(transactions: typeof money.transactions, added: ReturnType<typeof line>[]) {
    const me = await person();
    money.plaid = [
      { id: 1, type: "depository", name: "Chequing", institution_name: "TD Bank", display_name: "TD Chequing", mask: "1234", balance: "4210.55", to_base: 4210.55, currency: "cad", status: "active" },
      { id: 2, type: "credit", name: "Visa", institution_name: "TD Bank", display_name: "TD Visa", mask: "9876", balance: "1312.40", to_base: 1312.4, currency: "cad", status: "active" },
    ];
    money.crypto = [];
    money.manual = [];
    money.transactions = transactions;
    bank.news[0].added = added;
    await saveKey(database, me, desk.vault, { key: FAKE_KEY, since: ago(300), leftOut: [] });
    await lunchMoney(me);
    return me;
  }
  const parts = () => [purchase(101, 2, "Costco food", 60, 13, { split_parent_id: 100 }), purchase(102, 2, "Costco tires", 40, 13, { split_parent_id: 100 })];
  const whole = () => purchase(100, 2, "Costco", 100, 13);

  test("a purchase split there stays split, whoever comes first", async () => {
    const me = await setUp(parts(), [visa("a", 2, "COSTCO", 100), visa("b", 1, "COSTCO", 100)]);
    await connect(me);
    await run(me);
    // The other one for the same amount is another purchase
    const both = ["COSTCO 100", "Costco food 60", "Costco tires 40"];
    expect(await show(me)).toEqual(both);
    await lunchMoney(me);
    await run(me);
    expect(await show(me)).toEqual(both);

    // Put back together there, and the bank says it all again
    money.transactions = [whole()];
    await lunchMoney(me);
    await run(me);
    expect(await show(me)).toEqual(["COSTCO 100", "Costco 100"]);
  });

  test("split after both had it, and split before Lunch Money was read", async () => {
    const me = await setUp([whole()], [visa("a", 2, "COSTCO", 100)]);
    await connect(me);
    await run(me);
    expect(await show(me)).toEqual(["Costco 100"]);
    money.transactions = parts();
    await lunchMoney(me);
    await run(me);
    expect(await show(me)).toEqual(["Costco food 60", "Costco tires 40"]);

    bank.news.push({ added: [visa("late", 0, "COSTCO", 30)], modified: [], removed: [] });
    await run(me);
    money.transactions.push(purchase(201, 0, "Costco", 10, 13, { split_parent_id: 200 }), purchase(202, 0, "Costco", 20, 13, { split_parent_id: 200 }));
    await lunchMoney(me);
    expect(await show(me)).toEqual(["Costco 10", "Costco 20", "Costco food 60", "Costco tires 40"]);
  });

  test("purchases grouped there are the group here", async () => {
    const group = [
      purchase(300, 4, "Boots, one pair back", 90, 11, { is_group_parent: true, plaid_account_id: null }),
      purchase(301, 4, "Boots", 180, 11, { group_parent_id: 300 }), purchase(302, 3, "Boots", -90, 11, { group_parent_id: 300 }),
    ];
    const lines = [visa("out", 4, "BOOTS", 180), visa("back", 3, "BOOTS", -90)];
    const me = await setUp(group, lines);
    await connect(me);
    await run(me);
    expect(await show(me)).toEqual(["Boots, one pair back 90"]);

    const later = await setUp([purchase(301, 4, "Boots", 180, 11), purchase(302, 3, "Boots", -90, 11)], lines);
    await connect(later);
    await run(later);
    expect(await show(later)).toEqual(["Boots -90", "Boots 180"]);
    money.transactions = group;
    await lunchMoney(later);
    await run(later);
    expect(await show(later)).toEqual(["Boots, one pair back 90"]);
  });

  test("what was sorted here before Lunch Money had it stays where it was put", async () => {
    const me = await setUp([], [line("l", "visa", 3, "LOBLAWS", 20, "FOOD_AND_DRINK_GROCERIES"), visa("o", 3, "ODD SHOP", 7)]);
    await connect(me);
    await run(me);
    const { spending, currentPlan, revision } = await read(me);
    const food = currentPlan.categories.find(({ name }) => name === "Food")!.id;
    await save(me, { spending: { ...spending, transactions: spending.transactions.map((row) => (row.label === "ODD SHOP" ? { ...row, target: food } : row)) } }, revision);
    money.transactions = [purchase(1, 3, "Loblaws", 20, 13), purchase(2, 3, "Odd shop", 7, 13)];
    await lunchMoney(me);
    expect(await labels(me, "Odd shop")).toMatchObject([{ target: food, category: "Pets" }]);
    // Nobody had sorted this one, so Lunch Money's category decides
    expect((await labels(me, "Loblaws"))[0]).toMatchObject({ category: "Pets" });
    expect((await labels(me, "Loblaws"))[0].target).not.toBe(food);
    // Moved there later, it follows
    money.transactions[1] = { ...money.transactions[1], category_id: 11 };
    await lunchMoney(me);
    expect((await labels(me, "Odd shop"))[0].category).toBe("Food › Groceries");
  });

  test("an account added as new can be matched later, and taken apart again", async () => {
    const me = await setUp([...parts(), purchase(3, 3, "Loblaws", 20, 13)], [visa("a", 2, "COSTCO", 100), visa("l", 3, "LOBLAWS", 20), visa("only", 1, "ODD SHOP", 7)]);
    const before = await worthOf(me);
    const { id } = await connect(me, { chq: "new", visa: "new" });
    await run(me);
    expect(await show(me)).toHaveLength(6);
    expect(Object.keys(await worthOf(me))).toHaveLength(4);
    const { spending, currentPlan, revision } = await read(me);
    const food = currentPlan.categories.find(({ name }) => name === "Food")!.id;
    await save(me, { spending: { ...spending, transactions: spending.transactions.map((row) => (["ODD SHOP", "LOBLAWS"].includes(row.label) ? { ...row, target: food } : row)) } }, revision);

    const again = async (pick: (name: string) => Place | undefined) => {
      const review = await reviewBank(desk, me, id);
      const named = (name: string) => review.here.find((one) => one.name === name)?.id;
      await placeAccounts(desk, me, id, { chq: named(pick("chq") ?? "") ?? pick("chq") ?? "new", visa: named(pick("visa") ?? "") ?? pick("visa") ?? "new" }, TODAY);
      return review;
    };
    const review = await again((one) => (one === "chq" ? "TD Chequing" : "TD Visa"));
    expect(review.here.filter(({ isOwn }) => isOwn)).toHaveLength(2);
    const matched = ["Costco food 60", "Costco tires 40", "Loblaws 20", "ODD SHOP 7"];
    for (const step of [async () => {}, () => run(me), () => lunchMoney(me), () => run(me)]) {
      await step();
      expect(await show(me)).toEqual(matched);
      expect(await worthOf(me)).toEqual(before);
    }
    expect((await labels(me, "ODD SHOP"))[0].target).toBe(food);
    expect((await labels(me, "Loblaws"))[0].target).toBe(food);
    // Said again, it changes nothing
    const { revision: settled } = await read(me);
    await again((one) => (one === "chq" ? "TD Chequing" : "TD Visa"));
    expect((await read(me)).revision).toBe(settled);

    // The card was another one after all
    await again((one) => (one === "chq" ? "TD Chequing" : "new"));
    await run(me);
    await lunchMoney(me);
    expect(await show(me)).toEqual(["COSTCO 100", "Costco food 60", "Costco tires 40", "LOBLAWS 20", "Loblaws 20", "ODD SHOP 7"]);
    expect(Object.keys(await worthOf(me))).toHaveLength(3);

    // Left out, it stops and what it brought stays
    await again((one) => (one === "chq" ? "TD Chequing" : "skip"));
    bank.news.push({ added: [visa("later", 0, "LATER", 5)], modified: [], removed: [] });
    await run(me);
    expect(await labels(me, "LATER")).toEqual([]);
    expect(await show(me)).toHaveLength(6);
  }, 20_000);

  test("Lunch Money connected after the bank can be matched too", async () => {
    const me = await person();
    bank.news[0].added = [visa("a", 2, "COSTCO", 100)];
    const { id } = await connect(me);
    await run(me);
    money.plaid = [{ id: 2, type: "credit", name: "Visa", institution_name: "TD Bank", display_name: "TD Visa", mask: "9876", balance: "1312.40", to_base: 1312.4, currency: "cad", status: "active" }];
    money.crypto = [];
    money.manual = [];
    money.transactions = [whole()];
    await saveKey(database, me, desk.vault, { key: FAKE_KEY, since: ago(300), leftOut: [] });
    await lunchMoney(me);
    expect(Object.keys(await worthOf(me))).toHaveLength(3);
    const { here, accounts } = await reviewBank(desk, me, id);
    await placeAccounts(desk, me, id, { chq: accounts.find((one) => one.id === "chq")!.place, visa: here.find(({ name }) => name === "TD Visa")!.id }, TODAY);
    expect(await show(me)).toEqual(["Costco 100"]);
    expect(Object.values(await worthOf(me))).toEqual([4210.55, -1312.4]);
    await run(me);
    expect(await show(me)).toEqual(["Costco 100"]);
  });
});

describe("the same money from two places counts once", () => {
  test("Lunch Money first, then the bank itself", async () => {
    const me = await person();
    money.plaid = [
      { id: 1, type: "depository", name: "Chequing", institution_name: "TD Bank", display_name: "TD Chequing", mask: "1234", balance: "4210.55", to_base: 4210.55, currency: "cad", status: "active" },
      { id: 2, type: "credit", name: "Visa", institution_name: "TD Bank", display_name: "TD Visa", mask: "9876", balance: "1312.40", to_base: 1312.4, currency: "cad", status: "active" },
      { id: 3, type: "credit", name: "Visa", institution_name: "RBC", display_name: "RBC Visa", mask: "5555", balance: "10.00", to_base: 10, currency: "cad", status: "active" },
    ];
    money.crypto = [];
    money.manual = [];
    money.transactions = [
      ...Array.from({ length: 60 }, (_, index) => purchase(index + 1, index + 1, "Loblaws", 62.4 + index, 13)),
      // On another card, and so another purchase
      purchase(500, 1, "Corner store", 62.4, 13, { plaid_account_id: 3 }),
    ];
    await saveKey(database, me, desk.vault, { key: FAKE_KEY, since: ago(300), leftOut: [] });
    await sync(database, me, desk.vault, TODAY, []);
    const before = await worthOf(me);

    const { review } = await connect(me);
    const names = new Map(review.here.map(({ id, name }) => [id, name]));
    expect(review.accounts.map(({ place }) => names.get(place))).toEqual(["TD Chequing", "TD Visa"]);
    await run(me);
    expect(await worthOf(me)).toEqual(before);
    const shops = await labels(me, "Loblaws");
    expect(shops).toHaveLength(60);
    // Still sorted by the person's own category there
    expect(new Set(shops.map(({ category }) => category))).toEqual(new Set(["Pets"]));
    expect(await labels(me, "Corner store")).toHaveLength(1);
    const total = (await read(me)).spending.transactions.length;

    // A correction at the bank leaves them alone, and Lunch Money finds what the bank brought first
    bank.news.push({
      added: [line("new", "visa", 0, "PET VALU", 18, "GENERAL_MERCHANDISE_PET_SUPPLIES")],
      modified: [line("g0", "visa", 1, "LOBLAWS 1029", 62.4, "GENERAL_MERCHANDISE_SUPERSTORES")], removed: [],
    });
    await run(me);
    money.transactions.push(purchase(900, 0, "Pet Valu", 18, 13), purchase(901, 0, "Pet Valu", 18, 13, { plaid_account_id: 3 }));
    await sync(database, me, desk.vault, TODAY, []);
    await run(me);
    const after = (await read(me)).spending.transactions;
    expect(after).toHaveLength(total + 2);
    expect(after.filter(({ category }) => category === "Pets")).toHaveLength(63);
  }, 20_000);

  test("a bank file first, then the bank, then the file again", async () => {
    const me = await person();
    const rows = [{ date: ago(1), label: "LOBLAWS #1029 TORONTO", amount: 62.4 }, { date: ago(30), label: "Loblaws", amount: 91.4 }];
    const state = await read(me);
    await save(me, { spending: addRows(state.spending, state.currentPlan, rows).log }, state.revision);
    await connect(me);
    await run(me);
    const { spending, currentPlan } = await read(me);
    expect(spending.transactions.filter(({ amount }) => amount === 62.4 || amount === 91.4)).toHaveLength(2);
    expect(addRows(spending, currentPlan, rows).added).toEqual([]);
  });

  test("the same login twice is turned away before it costs anything", async () => {
    const me = await person();
    await connect(me);
    bank.asked = [];
    await expect(connectBank(desk, me, PICKED)).rejects.toMatchObject({ reason: "twice" });
    expect(bank.asked).not.toContain("/item/public_token/exchange");
    // Another login at that bank is fine
    await connectBank(desk, me, { ...PICKED, accounts: [{ name: "Joint", mask: "7777" }] });
  });

  test("disconnected and connected again", async () => {
    const me = await person();
    const { id } = await connect(me);
    await run(me);
    const before = { worth: await worthOf(me), count: (await read(me)).spending.transactions.length };
    await disconnectBank(desk, me, id);
    expect(bank.tokens.size).toBe(0);
    expect((await getBanks(desk, me)).banks).toEqual([]);
    expect({ worth: await worthOf(me), count: (await read(me)).spending.transactions.length }).toEqual(before);

    // Everything has another id this time, as it does at Plaid
    const renamed = (text: string) => `${text}-again`;
    bank.accounts = bank.accounts.map((one) => ({ ...one, account_id: renamed(one.account_id) }));
    bank.news[0].added = bank.news[0].added.map((row) => ({ ...row, transaction_id: renamed(String(row.transaction_id)), account_id: renamed(String(row.account_id)) }));
    await connect(me);
    await run(me);
    expect({ worth: await worthOf(me), count: (await read(me)).spending.transactions.length }).toEqual(before);
  });
});

test("an account that's left out stays out, and one place can't be used twice", async () => {
  const me = await person();
  const id = await connectBank(desk, me, PICKED);
  // Nothing comes in before someone has looked at the accounts
  expect(await run(me)).toBe(false);
  await expect(placeAccounts(desk, me, id, { chq: "new" })).rejects.toThrow("without a place");
  await expect(placeAccounts(desk, me, id, { chq: "new", visa: crypto.randomUUID() })).rejects.toThrow("Not a place");
  await placeAccounts(desk, me, id, { chq: "new", visa: "skip" });
  await run(me);
  expect(await labels(me, "Loblaws")).toEqual([]);
  expect(Object.keys(await worthOf(me))).toEqual(["TD Canada Trust Everyday Chequing"]);
});

test("a bank that renames an account doesn't make it a second one", async () => {
  const me = await person();
  await connect(me);
  await run(me);
  bank.accounts = [account("chq-2", "depository", "checking", "Unlimited Chequing", "1234", 5000), bank.accounts[1]];
  await run(me);
  expect(await worthOf(me)).toMatchObject({ "TD Canada Trust Everyday Chequing": 5000 });
  expect(Object.keys(await worthOf(me))).toHaveLength(2);
});

test("purchases in US dollars count for what they came to in Canadian ones", async () => {
  const me = await person();
  bank.accounts.push(account("us", "depository", "checking", "US Chequing", "4444", 100, "USD"));
  bank.news[0].added.push(line("usd", "us", 2, "DINER NYC", 30, "FOOD_AND_DRINK_RESTAURANT", { iso_currency_code: "USD" }));
  await connect(me);
  await run(me);
  // At 0.75, which stands in until the central bank's rates arrive
  expect((await labels(me, "DINER NYC"))[0].amount).toBe(40);
});

describe("keeping it safe and affordable", () => {
  test("the bank wanting a new sign-in is said, and changes nothing", async () => {
    const me = await person();
    const { id } = await connect(me);
    await run(me);
    const before = await worthOf(me);
    bank.failWith = { error_type: "ITEM_ERROR", error_code: "ITEM_LOGIN_REQUIRED" };
    await run(me);
    expect((await getBanks(desk, me)).banks[0].problem).toBe("sign-in");
    expect(await worthOf(me)).toEqual(before);
    expect(await startLink(desk, me, id)).toBe("link-again");
    bank.failWith = null;
    await run(me);
    expect((await getBanks(desk, me)).banks[0].problem).toBeNull();
  });

  test("nobody can connect more than their share, nor everyone together", async () => {
    const [count] = await database.asSystem((db) => db.query<{ n: number }>("select count(*)::int as n from connections where source = 'plaid'"));
    const limited = (person: number, more: number): Desk => ({ ...desk, plaid: { ...desk.plaid, limits: { person, everyone: count.n + more } } });
    const [me, other] = [await person(), await person()];
    const tight = limited(1, 2);
    const id = await connectBank(tight, me, PICKED);
    await expect(startLink(tight, me, null)).rejects.toMatchObject({ reason: "full" });
    // Ending one doesn't free its place, as on Plaid's Trial
    await disconnectBank(tight, me, id);
    expect((await getBanks(tight, me)).left).toBe(0);
    bank.asked = [];
    await expect(connectBank(tight, me, PICKED)).rejects.toMatchObject({ reason: "full" });
    expect(bank.asked).toEqual([]);
    // Both want the last one at once
    const results = await Promise.allSettled([connectBank(limited(5, 2), other, PICKED), connectBank(limited(5, 2), await person(), PICKED)]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  });

  test("a token can't be read from the database, by its owner or anyone else", async () => {
    const [me, other] = [await person(), await person()];
    const { id } = await connect(me);
    const token = [...bank.tokens][0];
    const dump = await database.asSystem((db) => db.query("select c.*, k.* from connections c join connection_keys k on k.connection_id = c.id where c.id = $1", [id]));
    expect(JSON.stringify(dump)).not.toContain(token);
    expect((dump[0] as { sealed: string }).sealed).toStartWith("v1.");
    await expect(database.asUser(me, (db) => db.query("select * from connection_keys"))).rejects.toThrow("permission denied");
    await expect(reviewBank(desk, other, id)).rejects.toMatchObject({ reason: "gone" });
    await disconnectBank(desk, other, id);
    expect(bank.tokens.has(token)).toBe(true);
    // A copy of the database, as previews have, opens nothing
    await expect(reviewBank({ ...desk, vault: createVault(randomBytes(32)) }, me, id)).rejects.toMatchObject({ reason: "gone" });
  });

  test("one whose access was taken back is replaced by connecting it again", async () => {
    const me = await person();
    const { id } = await connect(me);
    await run(me);
    const before = await worthOf(me);
    bank.tokens.clear();
    await run(me);
    expect((await getBanks(desk, me)).banks[0].problem).toBe("gone");
    const again = await connect(me);
    expect(again.id).not.toBe(id);
    await run(me);
    expect((await getBanks(desk, me)).banks).toMatchObject([{ id: again.id, problem: null }]);
    expect(await worthOf(me)).toEqual(before);
  });

  test("a bank stays connected when Plaid can't be told to end it", async () => {
    const me = await person();
    const { id } = await connect(me);
    await expect(disconnectBank({ ...desk, plaid: { ...desk.plaid, api: "http://localhost:1" } }, me, id)).rejects.toMatchObject({ reason: "unreachable" });
    expect((await getBanks(desk, me)).banks).toHaveLength(1);
  });

  test("starting over keeps the bank, and brings it all back once asked", async () => {
    const me = await person();
    const { id } = await connect(me);
    await run(me);
    await startOver(database, me, { keepKey: false, today: TODAY });
    expect(await run(me)).toBe(false);
    expect((await getBanks(desk, me)).banks[0].isWaiting).toBe(true);
    await placeAccounts(desk, me, id, { chq: "new", visa: "new" });
    await run(me);
    expect(await labels(me, "Loblaws")).toHaveLength(60);
  });

  test("a preview never reaches real banks, and a typo in a limit allows none", () => {
    const keys = { PLAID_CLIENT_ID: "a", PLAID_SECRET: "b" };
    expect(readPlaidSettings({})).toBeNull();
    expect(readPlaidSettings({ ...keys, PLAID_ENV: "production", VERCEL_ENV: "preview" })).toMatchObject({ isTest: true, api: "https://sandbox.plaid.com" });
    expect(readPlaidSettings({ ...keys, PLAID_ENV: "production", VERCEL_ENV: "production", PLAID_BANKS_TOTAL: "lots" }))
      .toMatchObject({ isTest: false, api: "https://production.plaid.com", limits: { person: 3, everyone: 0 } });
  });
});

test("Plaid's categories in words that plans use", () => {
  expect(readCategory("FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES")).toEqual(["Food and drink", "Groceries"]);
  expect(readCategory("TRAVEL", "TRAVEL_OTHER_TRAVEL")).toEqual(["Travel"]);
  expect(readCategory("SOMETHING_NEW", "SOMETHING_NEW_ENTIRELY")).toBeNull();
  const sorted = (name: string, amount: number, primary: string, detailed: string) => sortTransaction({ name, amount, personal_finance_category: { primary, detailed } }).kind;
  expect(sorted("TFR TO SAVINGS", 200, "TRANSFER_OUT", "TRANSFER_OUT_SAVINGS")).toBe("transfer");
  expect(sorted("INTERAC E-TRANSFER", 200, "TRANSFER_OUT", "TRANSFER_OUT_ACCOUNT_TRANSFER")).toBe("spending");
  expect(sorted("MORTGAGE", 2000, "LOAN_PAYMENTS", "LOAN_PAYMENTS_MORTGAGE_PAYMENT")).toBe("spending");
});
