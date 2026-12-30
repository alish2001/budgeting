import { reviewSummary } from "@/backend/imports/preview";
import { importOnce } from "@/backend/imports/connection";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import type { Database } from "@/backend/db";
import { answer, FAKE_KEY, madeUpMoney, purchase } from "@/backend/__tests__/fake-lunch-money";
import { createInPage } from "@/backend/in-page";
import { getConnection, readWithSavedKey, removeKey, saveKey, sync } from "@/backend/imports/connection";
import { fetchLunchMoney } from "@/backend/imports/lunch-money";
import { syncLunchMoney } from "@/backend/imports/sync";
import { carryOutChange, undoChanges } from "@/backend/purchases/change";
import { startOver } from "@/backend/start-over";
import { migrate } from "@/backend/migrations";
import { addPerson } from "@/backend/people";
import { loadState, saveState, type AppState, type StoredState } from "@/backend/plan-store";
import { createVault } from "@/backend/vault";

import { applyImport, getImportBase } from "@/lib/account-import";
import { draftPlan } from "@/lib/plan-draft";
import { EMPTY_SPENDING, sortTransaction, TRANSFER, transferWith } from "@/lib/spending";
import { getMoves, unlinkTransaction } from "@/lib/transfers";
import { createDefaultPlan } from "@/lib/budget-plan";
import { accountLabel, readLunchMoney } from "@/lib/lunch-money";
import { describePurchases } from "@/lib/purchases";
import { getWrapped } from "@/lib/wrapped/story";

const TODAY = new Date().toISOString().slice(0, 10);
const SINCE = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10);
const vault = createVault(randomBytes(32));
let database: Database;
let money = madeUpMoney();
let people = 0;
const asked: string[] = [];
const server = Bun.serve({
  port: 0,
  fetch(request) {
    asked.push(request.method);
    return answer(money, request);
  },
});

beforeAll(async () => {
  process.env.LUNCH_MONEY_API = `http://localhost:${server.port}`;
  database = await createInPage();
  await migrate(database);
}, 30_000);
afterAll(async () => {
  delete process.env.LUNCH_MONEY_API;
  await server.stop(true);
});
beforeEach(() => {
  money = madeUpMoney();
});

async function person(): Promise<string> {
  people += 1;
  const id = `00000000-0000-4000-9000-${String(people).padStart(12, "0")}`;
  await addPerson(database, id);
  return id;
}
const read = (me: string) => database.asUser(me, loadState) as Promise<StoredState>;
const save = (me: string, changes: Partial<AppState>, revision: number) =>
  database.asUser(me, (db, space) => saveState(db, space, changes, { revision, today: TODAY }));
const connect = (me: string, leftOut: string[] = []) => saveKey(database, me, vault, { key: FAKE_KEY, since: SINCE, leftOut });
const run = async (me: string) => {
  const result = await sync(database, me, vault, TODAY, []);
  if (!result || !("counts" in result)) throw new Error(`No sync: ${JSON.stringify(result)}`);
  return result.counts;
};
const accountsOf = async (me: string) => {
  const { currentPlan } = await read(me);
  return Object.fromEntries([
    ...(currentPlan.settings.assets ?? []).map(({ label, value }) => [label, value]),
    ...currentPlan.budgetItems.flatMap(({ label, debt }) => (debt ? [[label, -debt.balance]] : [])),
  ]);
};

/** What the app does: import, save it all, keep the key, sync. */
async function importInApp(me: string) {
  const data = await readLunchMoney({
    key: FAKE_KEY, since: SINCE, until: TODAY, signal: new AbortController().signal, onProgress: () => {}, api: process.env.LUNCH_MONEY_API,
  } as Parameters<typeof readLunchMoney>[0]);
  const base = getImportBase(createDefaultPlan());
  const rows = draftPlan(base, data).rows;
  const { plan, log } = applyImport(base, EMPTY_SPENDING, data, {
    accountIds: new Set(data.accounts.map(({ id }) => id)), withTransactions: true, replacesUnlisted: false,
    draft: { rows, arrangement: "groups", designLanguage: undefined as never },
  });
  await save(me, { currentPlan: plan, spending: log, savedBudgets: [] }, 0);
  await connect(me);
  return { plan, log };
}
const labelOf = (state: StoredState, target?: string) =>
  state.currentPlan.budgetItems.find(({ id }) => id === target)?.label ?? target;
const find = (state: StoredState, id: number) => state.spending.transactions.find((row) => row.id === `lunchmoney:${id}`);

test("a purchase that a sync brings in later is described like the rest of its shop", async () => {
  const me = await person();
  await importInApp(me);
  await run(me);
  const { spending, revision } = await read(me);
  const shops = { "noodle house": { name: "Noodle House", path: ["Food", "Eating out", "Noodles"], tags: { need: "Want" }, unsure: false } };
  await save(me, { spending: { ...spending, tags: { angles: [{ id: "need", label: "Need or want" }], shops, own: {} } } }, revision);
  const visits = async () => {
    const state = await read(me);
    const lens = describePurchases(state.currentPlan, state.spending)!;
    expect(lens.merchants.find(({ name }) => name === "Noodle House")).toMatchObject({ path: ["Food", "Eating out", "Noodles"], tags: { need: "Want" } });
    return lens.purchases.filter(({ merchant }) => merchant === "Noodle House");
  };
  const before = (await visits()).length;
  money.transactions.push(purchase(9100, 1, "NOODLE HOUSE #4", 21, null));
  await run(me);
  const after = await visits();
  expect(after).toHaveLength(before + 1);
  expect(after.at(-1)!.own).toBeUndefined();
});

describe("the saved key", () => {
  test("is encrypted, out of the person's reach, and gone when removed", async () => {
    const me = await person();
    expect((await getConnection(database, me, vault)).isSaved).toBe(false);
    await connect(me);
    expect(await getConnection(database, me, vault)).toEqual({ canSave: true, isSaved: true, isPaused: false, lastSyncedAt: null, problem: null });
    const [row] = await database.asSystem((db) => db.query<{ sealed: string }>("select sealed from connection_keys order by created_at desc limit 1"));
    expect(row.sealed).not.toContain(FAKE_KEY);
    expect(Buffer.from(row.sealed.split(".")[1], "base64").toString("latin1")).not.toContain(FAKE_KEY);
    expect(database.asUser(me, (db) => db.query("select * from connection_keys"))).rejects.toThrow();
    await save(me, { currentPlan: createDefaultPlan(), spending: EMPTY_SPENDING, savedBudgets: [] }, 0);
    await run(me);
    const before = await accountsOf(me);
    await removeKey(database, me);
    expect(await getConnection(database, me, vault)).toEqual({ canSave: true, isSaved: false, isPaused: false, lastSyncedAt: null, problem: null });
    expect(await sync(database, me, vault, TODAY, [])).toBeNull();
    expect(await accountsOf(me)).toEqual(before);
  });

  test("can be swapped for another that carries on from the same day", async () => {
    const me = await person();
    await connect(me, ["lunchmoney-manual:1"]);
    money.key = "a-newer-key";
    await saveKey(database, me, vault, { key: "a-newer-key", since: null, leftOut: [] });
    const rows = await database.asUser(me, (db) => db.query<{ since: string; left_out: number }>(
      "select reads_since as since, (select count(*)::int from source_records where account_id is null and kind = 'account') as left_out from connections"));
    expect(rows).toEqual([{ since: SINCE, left_out: 1 }]);
    expect(await sync(database, me, vault, TODAY, [])).toHaveProperty("counts");
  });

  test("can't be opened with another secret, for another connection, or once changed", () => {
    const sealed = vault.seal("secret", "one");
    expect(vault.open(sealed, "one")).toBe("secret");
    expect(() => vault.open(sealed, "two")).toThrow();
    expect(() => createVault(randomBytes(32)).open(sealed, "one")).toThrow();
    const bytes = Buffer.from(sealed.split(".")[1], "base64");
    bytes[bytes.length - 1] ^= 1;
    expect(() => vault.open(`v1.${bytes.toString("base64")}`, "one")).toThrow();
  });

  test("a wrong one isn't saved, and one that stops working says so and changes nothing", async () => {
    const me = await person();
    expect(saveKey(database, me, vault, { key: "nope", since: SINCE, leftOut: [] })).rejects.toThrow();
    expect((await getConnection(database, me, vault)).isSaved).toBe(false);
    await connect(me);
    await run(me);
    const before = await read(me);
    money.key = "another";
    expect(await sync(database, me, vault, TODAY, [])).toEqual({ problem: "key" });
    expect((await getConnection(database, me, vault)).problem).toBe("key");
    expect(await read(me)).toEqual(before);
    money.key = FAKE_KEY;
    await run(me);
    expect((await getConnection(database, me, vault)).problem).toBeNull();
  });
});

describe("starting over", () => {
  const spaceTables = `select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid
    where a.attname = 'space_id' and c.relkind = 'r' and c.relnamespace = 'public'::regnamespace`;
  const countAll = (me: string) =>
    database.asUser(me, async (db, space) => {
      const counts: Record<string, number> = {};
      for (const { name } of await db.query<{ name: string }>(spaceTables)) {
        counts[name] = (await db.query(`select 1 from ${name} where space_id = $1`, [space])).length;
      }
      return counts;
    });

  test("wipes one person's data, keeps their key unused, and brings back only what they import again", async () => {
    const [me, other] = [await person(), await person()];
    await importInApp(me);
    await importInApp(other);
    await run(me);
    await run(other);
    const [before, theirs] = [await read(me), await countAll(other)];

    await startOver(database, me, { keepKey: true, today: TODAY });
    const blank = await read(me);
    expect(blank.spending.transactions).toEqual([]);
    expect([blank.currentPlan.budgetItems, blank.currentPlan.incomeItems, blank.currentPlan.settings.assets]).toEqual([[], [], undefined]);
    // Everything but the blank plan and the connection, whatever tables are added later.
    const { plans, connections, categories, plan_categories, app_ids, members, ...rest } = await countAll(me);
    expect([plans, connections, categories, plan_categories, members]).toEqual([1, 1, 3, 3, 1]);
    expect(app_ids).toBeLessThanOrEqual(3);
    expect(Object.entries(rest).filter(([, count]) => count > 0)).toEqual([]);
    expect(await countAll(other)).toEqual(theirs);

    // A device that was away can neither save what it had nor mistake it for the newest.
    expect(save(me, { currentPlan: before.currentPlan }, before.revision)).rejects.toThrow();
    expect(before.revision).toBeLessThan(blank.freshFrom!);
    expect(blank.revision).toBeGreaterThanOrEqual(blank.freshFrom!);

    expect(await getConnection(database, me, vault)).toMatchObject({ isSaved: true, isPaused: true, lastSyncedAt: null });
    expect(await sync(database, me, vault, TODAY, [])).toBeNull();
    const data = await readWithSavedKey(database, me, vault, SINCE, TODAY);
    expect(data?.transactions.length).toBe(before.spending.transactions.length);
    expect((await read(me)).spending.transactions).toEqual([]);

    await saveKey(database, me, vault, { key: null, since: SINCE, leftOut: [] });
    expect((await getConnection(database, me, vault)).isPaused).toBe(false);
    await run(me);
    expect((await read(me)).spending.transactions).toHaveLength(before.spending.transactions.length);
  });

  test("removes the key when asked, and a sync that was under way stores nothing", async () => {
    for (const keepKey of [true, false]) {
      const me = await person();
      await importInApp(me);
      const [{ id }] = await database.asUser(me, (db) => db.query<{ id: string }>("select id from connections"));
      const data = await fetchLunchMoney({ key: FAKE_KEY, since: SINCE, until: TODAY, signal: new AbortController().signal });
      await startOver(database, me, { keepKey, today: TODAY });
      expect((await getConnection(database, me, vault)).isSaved).toBe(keepKey);
      await syncLunchMoney(database, me, data, TODAY, id);
      expect((await read(me)).spending.transactions).toEqual([]);
      expect(await accountsOf(me)).toEqual({});
    }
  });

  test("works before anything was saved", async () => {
    const me = await person();
    await startOver(database, me, { keepKey: true, today: TODAY });
    expect((await read(me)).currentPlan.budgetItems).toEqual([]);
  });
});

describe("one to one with Lunch Money", () => {
  test("a sync right after importing in the app changes nothing, and neither does the next", async () => {
    const me = await person();
    await importInApp(me);
    const imported = await read(me);
    expect(await run(me)).toMatchObject({ added: 0, removed: 0, duplicates: 0 });
    const synced = await read(me);
    expect(synced.spending.transactions).toHaveLength(360);
    expect(synced.spending.transactions.map(({ id, target }) => [id, target]).sort()).toEqual(imported.spending.transactions.map(({ id, target }) => [id, target]).sort());
    expect(await accountsOf(me)).toEqual({ Civic: 21500, Chequing: 4210.55, "US savings": expect.any(Number), Bitcoin: expect.any(Number), Visa: -1312.4 });
    expect((await accountsOf(me)).Bitcoin).toBeCloseTo(6000, 0);
    expect((await accountsOf(me))["US savings"]).toBeGreaterThan(1200);
    await run(me);
    expect(await read(me)).toEqual(synced);
    expect(new Set(asked)).toEqual(new Set(["GET"]));
  });

  test("balances, new purchases, corrections and deletions", async () => {
    const me = await person();
    await importInApp(me);
    await run(me);
    money.plaid[0] = { ...money.plaid[0], balance: "5000.0000", to_base: 5000 };
    money.transactions = money.transactions.filter(({ id }) => id !== 1);
    money.transactions[0] = { ...money.transactions[0], amount: "30.0000", to_base: 30 };
    money.transactions.push(purchase(9001, 0, "Farm Boy", 44, 11), purchase(9002, 0, "Transfer", 100, 15));
    expect(await run(me)).toMatchObject({ added: 2, updated: 1, removed: 1 });
    const state = await read(me);
    expect((await accountsOf(me)).Chequing).toBe(5000);
    expect(find(state, 1)).toBeUndefined();
    expect(find(state, 2)?.amount).toBe(30);
    expect(labelOf(state, find(state, 9001)?.target)).toBe("Groceries");
    expect(find(state, 9002)?.target).toBe(TRANSFER);
  });

  test("what was sorted, typed or removed here stays that way", async () => {
    const me = await person();
    await importInApp(me);
    await run(me);
    const state = await read(me);
    const pets = state.currentPlan.budgetItems.find(({ label }) => label === "Pets")!;
    const mine = { id: crypto.randomUUID(), date: TODAY, label: "Cash market", amount: 15, target: pets.id };
    const transactions = state.spending.transactions
      .filter(({ id }) => id !== "lunchmoney:5")
      .map((row) => (row.id === "lunchmoney:6" ? { ...row, target: pets.id } : row));
    await save(me, { spending: { ...state.spending, transactions: [...transactions, mine] } }, state.revision);
    await run(me);
    const after = await read(me);
    expect(find(after, 5)).toBeUndefined();
    expect(labelOf(after, find(after, 6)?.target)).toBe("Pets");
    expect(after.spending.transactions.find(({ label }) => label === "Cash market")).toEqual(mine);
    // Until it's put somewhere else there.
    money.transactions = money.transactions.map((row) => (row.id === 6 ? { ...row, category_id: 11 } : row));
    await run(me);
    const moved = await read(me);
    expect(labelOf(moved, find(moved, 6)?.target)).toBe("Groceries");
  });

  test("a purchase from a bank file becomes the same one, not a second", async () => {
    const me = await person();
    const csv = { id: crypto.randomUUID(), date: money.transactions[0].date as string, label: "LOBLAWS 1023", amount: 62.4 };
    await save(me, { currentPlan: createDefaultPlan(), spending: { ...EMPTY_SPENDING, transactions: [csv] }, savedBudgets: [] }, 0);
    await connect(me);
    await run(me);
    expect((await read(me)).spending.transactions).toHaveLength(360);
    await run(me);
    expect((await read(me)).spending.transactions).toHaveLength(360);
  });

  test("renamed, new and regrouped categories", async () => {
    const me = await person();
    await importInApp(me);
    await run(me);
    const before = await read(me);
    const groceries = before.currentPlan.budgetItems.find(({ label }) => label === "Groceries")!;
    money.categories = [
      { id: 10, name: "Eating", is_group: true, children: [{ id: 11, name: "Supermarket" }, { id: 12, name: "Restaurants" }] },
      ...money.categories.slice(1),
      { id: 20, name: "Climbing" },
    ];
    money.transactions.push(purchase(9001, 0, "Rock Hall", 25, 20));
    await run(me);
    const after = await read(me);
    expect(after.currentPlan.budgetItems.find(({ id }) => id === groceries.id)).toMatchObject({ label: "Supermarket", amount: groceries.amount });
    expect(after.currentPlan.categories.map(({ name }) => name)).toContain("Eating");
    expect(after.currentPlan.categories.map(({ name }) => name)).not.toContain("Food");
    expect(after.currentPlan.budgetItems.find(({ label }) => label === "Climbing")?.amount).toBe(0);
    expect(labelOf(after, find(after, 9001)?.target)).toBe("Climbing");
    expect(find(after, 1)).toMatchObject({ target: groceries.id, category: "Eating › Supermarket" });
    await run(me);
    expect(await read(me)).toEqual(after);
  });

  test("a category that turns into a transfer takes its purchases out of spending", async () => {
    const me = await person();
    await importInApp(me);
    await run(me);
    money.categories = money.categories.map((raw) => (raw.id === 13 ? { ...raw, exclude_from_totals: true } : raw));
    await run(me);
    expect(find(await read(me), 3)?.target).toBe(TRANSFER);
  });

  test("a payment and its other side become one move, and stay apart once taken apart", async () => {
    const me = await person();
    money.transactions.push(
      purchase(8001, 3, "VISA PAYMENT", 640, 15, { plaid_account_id: 1 }),
      purchase(8002, 2, "PAYMENT RECEIVED - THANK YOU", -640, null),
    );
    await connect(me);
    await save(me, { currentPlan: createDefaultPlan(), spending: EMPTY_SPENDING, savedBudgets: [] }, 0);
    await run(me);
    const state = await read(me);
    const [out, into] = [find(state, 8001)!, find(state, 8002)!];
    expect([out.target, into.target]).toEqual([TRANSFER, TRANSFER]);
    expect(out.link).toBeDefined();
    expect(into.link).toBe(out.link);
    const [move] = getMoves(state.currentPlan, state.spending, [out, into]);
    expect(move).toMatchObject({ amount: 640, from: "Chequing", to: "Visa", kind: "Card payments" });

    await save(me, { spending: unlinkTransaction(state.spending, out.id) }, state.revision);
    money.transactions.push(purchase(8003, 1, "Loblaws", 5, 11));
    await run(me);
    const after = await read(me);
    expect(find(after, 8001)!.link).toBeUndefined();
    expect(find(after, 8002)).toMatchObject({ target: TRANSFER });
  });

  test("a transfer grouped there is its two sides here, and other groups stay one", async () => {
    const me = await person();
    await connect(me);
    await save(me, { currentPlan: createDefaultPlan(), spending: EMPTY_SPENDING, savedBudgets: [] }, 0);
    money.transactions.push(purchase(8101, 4, "To LOC", 300, null, { plaid_account_id: 1 }), purchase(8102, 4, "From chequing", -300, null, { plaid_account_id: 3 }));
    await run(me);
    expect(find(await read(me), 8101)!.link).toBeUndefined();
    money.transactions = money.transactions.map((raw) => ((raw.id as number) > 8100 ? { ...raw, group_parent_id: 8100 } : raw));
    money.transactions.push(
      purchase(8100, 4, "To LOC", 0, 15, { is_group_parent: true, plaid_account_id: null }),
      purchase(8200, 4, "Boots, one pair back", 90, 11, { is_group_parent: true }),
      purchase(8201, 4, "Boots", 180, 11, { group_parent_id: 8200 }), purchase(8202, 4, "Boots", -90, 11, { group_parent_id: 8200 }),
    );
    await run(me);
    const state = await read(me);
    expect(find(state, 8100)).toBeUndefined();
    expect(find(state, 8101)).toMatchObject({ target: TRANSFER, category: "Card payments", link: find(state, 8102)!.link! });
    expect(find(state, 8200)).toMatchObject({ amount: 90 });
    expect(find(state, 8201)).toBeUndefined();
    await run(me);
    expect(await read(me)).toEqual(state);
  });

  test("a transfer to an account, and a category of transfers, are still that after saving", async () => {
    const me = await person();
    await importInApp(me);
    await run(me);
    const state = await read(me);
    const visa = state.currentPlan.budgetItems.find(({ label }) => label === "Visa")!;
    const spending = sortTransaction(state.spending, state.currentPlan, "lunchmoney:3", transferWith(visa.id), "merchant");
    const currentPlan = { ...state.currentPlan, categories: state.currentPlan.categories.map((category) => ({ ...category, kind: "transfer" as const })) };
    await save(me, { spending, currentPlan }, state.revision);
    money.transactions.push(purchase(8301, 1, "Pet Valu", 5, 13));
    await run(me);
    const after = await read(me);
    expect(find(after, 3)?.target).toBe(transferWith(visa.id));
    expect(find(after, 8301)?.target).toBe(transferWith(visa.id));
    expect(after.currentPlan.categories.every(({ kind }) => kind === "transfer")).toBe(true);
    expect(describePurchases(after.currentPlan, after.spending)).toBeNull();
  });

  test("accounts that are renamed, closed or deleted", async () => {
    const me = await person();
    await importInApp(me);
    await run(me);
    money.plaid = [
      { ...money.plaid[0], name: "Everyday", display_name: "Everyday" },
      { ...money.plaid[1], status: "inactive" },
      { ...money.plaid[2], status: "deactivated" },
    ];
    money.manual = [];
    await run(me);
    const accounts = await accountsOf(me);
    expect(Object.keys(accounts).sort()).toEqual(["Bitcoin", "Everyday", "Visa"]);
    // Its past still counts.
    const [then] = await database.asUser(me, (db) => db.query<{ total: number }>(
      "select count(*)::int as total from accounts where closed_on is not null"));
    expect(then.total).toBe(2);
  });

  test("an account that was left out stays out, and its purchases still count", async () => {
    const me = await person();
    await connect(me, ["lunchmoney-plaid:2", "lunchmoney-crypto:1"]);
    await save(me, { currentPlan: createDefaultPlan(), spending: EMPTY_SPENDING, savedBudgets: [] }, 0);
    await run(me);
    await run(me);
    expect(Object.keys(await accountsOf(me)).sort()).toEqual(["Chequing", "Civic", "US savings"]);
    expect((await read(me)).spending.transactions).toHaveLength(360);
  });

  test("an account removed here isn't brought back", async () => {
    const me = await person();
    await importInApp(me);
    await run(me);
    const state = await read(me);
    const assets = state.currentPlan.settings.assets!.filter(({ label }) => label !== "Civic");
    await save(me, { currentPlan: { ...state.currentPlan, settings: { ...state.currentPlan.settings, assets } } }, state.revision);
    await run(me);
    expect(await accountsOf(me)).not.toHaveProperty("Civic");
  });

  test("an empty answer deletes nothing", async () => {
    const me = await person();
    await importInApp(me);
    await run(me);
    money.transactions = [];
    expect(await sync(database, me, vault, TODAY, [])).toEqual({ problem: "failed" });
    expect((await read(me)).spending.transactions).toHaveLength(360);
  });

  test("something bought abroad counts in the plan's currency, and saving it back changes nothing", async () => {
    const me = await person();
    money.transactions.push(purchase(9001, 0, "Diner NYC", 20, 12, { currency: "usd", to_base: 27.6, plaid_account_id: 3 }));
    await importInApp(me);
    await run(me);
    const state = await read(me);
    expect(find(state, 9001)?.amount).toBe(27.6);
    await save(me, { spending: state.spending }, state.revision);
    const rows = await database.asUser(me, (db) => db.query<{ units: number; base: number }>(
      "select units::float8 as units, base_units::float8 as base from transactions where label = 'Diner NYC'"));
    expect(rows).toEqual([{ units: -20, base: -27.6 }]);
  });
});

test("names here and there are the same", () => {
  expect(accountLabel(money.plaid[0])).toBe("Chequing");
});

test("your year is told from what a sync brought in, and grows with the next one", async () => {
  const me = await person();
  await importInApp(me);
  await run(me);
  const tell = async () => {
    const { currentPlan, spending } = await read(me);
    return getWrapped(describePurchases(currentPlan, spending)!)!;
  };
  const before = await tell();
  expect(before.places.map(({ name }) => name).sort()).toEqual(["Loblaws", "Noodle House", "Pet Valu"]);
  expect(before.kinds.map(({ label }) => label).sort()).toEqual(["Food", "Pets"]);
  money.transactions.push(purchase(9001, 1, "Kite Shop", 45, null), purchase(9002, 1, "Acme Payroll", -210, 14, { plaid_account_id: 1 }));
  await run(me);
  const after = await tell();
  expect(after.purchases).toHaveLength(before.purchases.length + 1);
  expect(after.total).toBeCloseTo(before.total + 45, 2);
});

test("manual sync reads old corrections, keeps absent history until full reconciliation", async () => {
  const me = await person();
  await importInApp(me);
  await run(me);
  money.transactions = money.transactions.filter(({ id }) => id !== 360);
  money.transactions[358] = { ...money.transactions[358], updated_at: new Date().toISOString(), amount: "40.0000", to_base: 40 };
  const delta = await fetchLunchMoney({
    key: FAKE_KEY, since: SINCE, until: TODAY, signal: AbortSignal.timeout(5000), lastSync: new Date(),
  });
  expect(delta.transactions.length).toBeLessThan(150);
  expect(delta.transactions.some(({ id }) => id === 359)).toBe(true);
  expect(await run(me)).toMatchObject({ updated: 1, removed: 0 });
  expect(find(await read(me), 360)).toBeDefined();
  expect(await sync(database, me, vault, TODAY, [], true)).toMatchObject({ counts: { removed: 1 } });
  expect(find(await read(me), 360)).toBeUndefined();
});

test("review summary preserves drafts without payees, one-time import needs no saved key", async () => {
  const me = await person();
  const currentPlan = createDefaultPlan();
  await save(me, { currentPlan, spending: EMPTY_SPENDING }, 0);
  const data = await readLunchMoney({ key: FAKE_KEY, since: SINCE, until: TODAY, signal: AbortSignal.timeout(5000),
    onProgress: () => {}, api: process.env.LUNCH_MONEY_API });
  const preview = reviewSummary(data);
  expect(preview.preview?.count).toBe(360);
  expect(JSON.stringify(preview)).not.toContain("Noodle House");
  for (const months of [3, 6, 12, 24]) expect(draftPlan(currentPlan, preview, months)).toEqual(draftPlan(currentPlan, data, months));
  expect(await importOnce(database, me, FAKE_KEY, SINCE, TODAY)).toMatchObject({ changed: 360 });
  expect((await read(me)).spending.transactions).toHaveLength(360);
  expect((await getConnection(database, me, vault)).isSaved).toBe(false);
});

test("purchases that come in later go where the assistant sent their shop, until that's undone", async () => {
  const me = await person();
  await save(me, { currentPlan: { ...createDefaultPlan(), id: "plan" } }, 0);
  await connect(me);
  await run(me);
  const { revision, currentPlan } = await read(me);
  const [{ id: target }] = currentPlan.categories;
  const loaded = { months: ["all"], ids: [] };
  const id = crypto.randomUUID();
  const done = await database.asUser(me, (db, space) => carryOutChange(db, space, {
    id, revision, loaded, change: { groups: [{ shops: ["pet valu"], purchases: [], target, everything: true, unsure: false }], links: [], linkTransfers: false, names: [] },
  }));
  expect(done.counts.sorted).toBe(90);
  const targetsOf = async (label: string) => new Set((await read(me)).spending.transactions.filter((one) => one.label === label).map((one) => one.target));
  money.transactions.push(purchase(9001, 0, "Pet Valu", 20, 13));
  expect((await run(me)).added).toBe(1);
  expect(await targetsOf("Pet Valu")).toEqual(new Set([target]));
  // The one that came in meanwhile wasn't part of the change, so it stays
  const undone = await database.asUser(me, async (db, space) => undoChanges(db, space, { changes: [id], isUndo: true, revision: done.revision, loaded }));
  expect(undone.kept).toBe(0);
  expect((await targetsOf("Pet Valu")).size).toBe(2);
});
