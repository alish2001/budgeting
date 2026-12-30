import { beforeAll, describe, expect, test } from "bun:test";
import type { Database } from "@/backend/db";
import { toUuid } from "@/backend/ids";
import { currency } from "@/backend/imports/batch";
import { findAssets } from "@/backend/imports/write";
import { createInPage } from "@/backend/in-page";
import { migrate } from "@/backend/migrations";
import type { Db } from "@/backend/db";
import { addPerson } from "@/backend/people";
import { loadState, RevisionConflict, saveState, type StoredState } from "@/backend/plan-store";
import { carryOutChange, prepareChange, undoChanges } from "@/backend/purchases/change";
import { bookRequest } from "@/backend/purchases/requests";
import { look, summarizePurchases } from "@/backend/purchases/look";
import type { BookQuery, Change, ChangeGroup } from "@/lib/assistant/books";
import { createLocalBooks } from "@/lib/assistant/local-books";
import { findAnswer, findMoves, summarizeLog, type Answer } from "@/lib/assistant/look";
import type { BudgetContextType } from "@/lib/budget-context";
import { createDefaultPlan } from "@/lib/budget-plan";
import { applyDelta } from "@/lib/purchase-delta";
import { EMPTY_SPENDING, merchantKey, NOT_SPENDING, TRANSFER, transferWith, type SpendingLog, type Transaction } from "@/lib/spending";
import type { BudgetCategory, BudgetPlan } from "@/types/budget";

let database: Database;
let people = 0;
const TODAY = "2026-12-20";

beforeAll(async () => {
  database = await createInPage();
  await migrate(database);
  await findAssets(database, [currency("CAD"), currency("USD")]);
}, 30_000);

/** Always the same numbers for the same seed, so a failure can be looked at again. */
function createDice(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { chance: (odds: number) => next() < odds, below: (most: number) => Math.floor(next() * most), pick: <Item>(list: Item[]) => list[Math.floor(next() * list.length)] };
}
type Dice = ReturnType<typeof createDice>;

/** Everyone has the same plan, with ids of their own. */
let plan: BudgetPlan, needs: BudgetCategory, wants: BudgetCategory;
function makePlan() {
  plan = createDefaultPlan();
  [needs, wants] = plan.categories = plan.categories.map((category) => ({ ...category, id: crypto.randomUUID() }));
  plan.categories.push(
    { ...wants, id: "eating", name: "Eating out", parentCategoryId: wants.id, kind: undefined, sortOrder: 20 },
    { ...wants, id: "moves", name: "Moves", kind: "transfer", parentCategoryId: null, sortOrder: 21 },
  );
  plan.budgetItems = [
    { id: "food", label: "Groceries", amount: 500, categoryId: needs.id, sortOrder: 0 },
    { id: "loan", label: "Car loan", amount: 300, categoryId: needs.id, sortOrder: 1, debt: { balance: 9_000, annualRate: 5 } },
    { id: "line", label: "Line of credit", amount: 150, categoryId: null, sortOrder: 2, debt: { balance: 2_000, annualRate: 8 } },
    { id: "card", label: "Visa", amount: 100, categoryId: needs.id, sortOrder: 3, debt: { balance: 700, annualRate: 20, repayment: { kind: "statement" } } },
    { id: "bar", label: "Bars", amount: 80, categoryId: "eating", sortOrder: 4 },
  ];
  plan.settings.assets = [{ id: "chequing", label: "Chequing", kind: "cash", value: 4_000 }];
}

const SHOPS = ["LOBLAWS 12", "Loblaws #4410", "Coffee Bar", "café olé’s", "PAYMENT THANK YOU", "INTERAC E-TRANSFER", "TFR TO SAVINGS", "LOAN PMT", "Uber*Trip 99", "100% Pure_Juice", " Padded Shop ", "Dentist"];
const getPlaces = () => [undefined, "food", "loan", "bar", "eating", wants.id, "moves", "gone", NOT_SPENDING, TRANSFER, transferWith("line"), transferWith("loan"), transferWith("card")];

function makeLog(dice: Dice, count: number): SpendingLog {
  const transactions = Array.from({ length: count }, (_, nth): Transaction => {
    const target = dice.pick(getPlaces());
    return {
      id: `t${nth}`, label: dice.pick(SHOPS), amount: (dice.below(400) + 1) * (dice.chance(0.25) ? -1 : 1) + (dice.chance(0.4) ? 0.35 : 0),
      date: `2026-${String(dice.below(12) + 1).padStart(2, "0")}-${String(dice.below(28) + 1).padStart(2, "0")}`,
      ...(target && { target }), ...(dice.chance(0.3) && { category: dice.pick(["Food › Coffee", "Travel"]) }), ...(dice.chance(0.2) && { note: dice.pick(["with Sam", "work trip"]) }),
    };
  });
  // Some moves with both sides
  for (let nth = 0; nth + 1 < count; nth += 9) {
    const [one, other] = [transactions[nth], transactions[nth + 1]];
    const link = crypto.randomUUID();
    transactions[nth] = { ...one, amount: Math.abs(one.amount), target: TRANSFER, link };
    transactions[nth + 1] = { ...other, amount: -Math.abs(one.amount), date: one.date, target: TRANSFER, link };
  }
  // And some that nobody has linked
  for (let nth = 4; nth + 1 < count; nth += 11) {
    const one = { ...transactions[nth], target: undefined, link: undefined };
    transactions[nth + 1] = { ...one, id: transactions[nth + 1].id, amount: -one.amount, label: "TFR FROM CHEQUING" };
  }
  const described = SHOPS.filter(() => dice.chance(0.6));
  return {
    ...EMPTY_SPENDING, transactions, names: { gone: ["Fun", "Old hobby"] },
    rules: { [merchantKey("LOBLAWS 12")]: "food", [merchantKey("Dentist")]: needs.id },
    tags: {
      angles: [{ id: "need", label: "Need" }],
      shops: Object.fromEntries(described.map((shop) => [merchantKey(shop), {
        name: shop.trim(), path: dice.pick([["Food"], ["Food", "Eating out"], ["Food", "Eating out", "Coffee"], ["Health"]]),
        tags: (dice.chance(0.7) ? { need: dice.pick(["Need", "Want"]) } : {}) as Record<string, string>, unsure: false,
      }])),
      own: { t3: { path: ["Gifts"], tags: { need: "Want" } }, t8: { name: "Someone’s birthday" } },
    },
  };
}

/** Someone with purchases, some of them on real accounts. What comes back is how the app has it. */
async function person(log: SpendingLog, dice = createDice(1)): Promise<{ me: string; state: StoredState }> {
  people += 1;
  const me = `00000000-0000-4000-9000-${String(people).padStart(12, "0")}`;
  await addPerson(database, me);
  const state = await database.asUser(me, async (db, space) => {
    await saveState(db, space, { currentPlan: plan, spending: log }, { revision: 0, today: TODAY });
    const accounts = ["chequing", "loan", "line", "card"].map((id) => toUuid(id, space));
    for (const { id } of log.transactions) {
      if (dice.chance(0.7)) await db.query("update transactions set account_id = $2 where id = $1 and exists (select 1 from accounts where id = $2)", [toUuid(id, space), dice.pick(accounts)]);
    }
    return (await loadState(db, space))!;
  });
  return { me, state };
}

const GROUPS: NonNullable<BookQuery["group"]>[] = ["none", "shop", "month", "category", "place", "kind", "detail", "need"];
function makeQuery(dice: Dice): BookQuery {
  return {
    group: dice.pick(GROUPS),
    ...(dice.chance(0.3) && { text: dice.pick(["coffee", "loblaws", "café oles", "food", "100%", "e_j", "work", "pure_juice"]) }),
    ...(dice.chance(0.3) && { from: dice.pick(["2026-03-01", "2026-06-15"]) }),
    ...(dice.chance(0.3) && { to: dice.pick(["2026-08-31", "2026-12-01"]) }),
    ...(dice.chance(0.2) && { least: 50 }), ...(dice.chance(0.2) && { most: 300 }),
    ...(dice.chance(0.15) && { waiting: true }), ...(dice.chance(0.15) && { undescribed: true }),
    ...(dice.chance(0.15) && { need: dice.pick(["Need", "Want"] as const) }),
    ...(dice.chance(0.25) && { in: dice.pick([{ item: "food" }, { item: "loan" }, { item: "line" }, { category: needs.id }, { category: wants.id }, { category: "eating" }]) }),
    ...(dice.chance(0.3) && { show: 1 + dice.below(5), skip: dice.below(4) }),
    ...(dice.chance(0.1) && { present: { title: "Test", as: "usual month" as const } }),
  };
}

/** Rows with the same total can come in either order. What a shop is an example of can too. */
const plain = (answer: Answer | { problem: string }) =>
  "problem" in answer ? answer : { ...answer, rows: answer.rows.map(({ total, count, planned }) => ({ total, count, planned })), names: null };

describe("questions the database answers", () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    test(`agree with counting them one by one, ${seed}`, async () => {
      makePlan();
      const dice = createDice(seed);
      const { me, state } = await person(makeLog(dice, 160), dice);
      const queries = Array.from({ length: 60 }, () => makeQuery(dice));
      const found = await database.asUser(me, (db, space) => look(db, space, { queries, transfers: true, today: TODAY }));
      expect(found.total).toBe(160);
      queries.forEach((query, nth) => {
        const expected = findAnswer(state.currentPlan!, state.spending!, query, TODAY);
        const answer = found.answers[nth];
        try {
          expect(plain(answer)).toEqual(plain(expected));
          if ("rows" in answer && "rows" in expected && !query.show) {
            const sorted = ({ rows }: Answer) => rows.map(({ id, name, total, detail }) => [id, name, total, detail].join("|")).sort();
            if (query.group !== "none" || answer.notShown === 0) expect(sorted(answer)).toEqual(sorted(expected));
          }
        } catch (problem) {
          console.error("Question", JSON.stringify(query));
          throw problem;
        }
      });
      expect(found.moves).toEqual(findMoves(state.currentPlan!, state.spending!));
      expect(await database.asUser(me, (db, space) => summarizePurchases(db, space))).toEqual(
        { ...summarizeLog(state.currentPlan!, state.spending!), kinds: expect.anything() });
    }, 30_000);
  }
});

const ALL = { months: ["all"], ids: [] };
const reload = (me: string) => database.asUser(me, async (db, space) => (await loadState(db, space))!);

/** Links have made-up ids: only who is with whom matters. */
function toComparable(log: SpendingLog) {
  const sides = Map.groupBy(log.transactions.filter(({ link }) => link), ({ link }) => link!);
  return {
    transactions: log.transactions.map(({ link, ...rest }) => ({ ...rest, link: link ? sides.get(link)!.map(({ id }) => id).sort().join() : undefined })),
    rules: log.rules, shops: log.tags?.shops ?? {}, own: log.tags?.own ?? {},
  };
}

function makeChange(dice: Dice, count: number): Change {
  const targets = getPlaces().filter((target) => target !== undefined && target !== "gone");
  const group = (): ChangeGroup => ({
    shops: dice.chance(0.8) ? [dice.pick(SHOPS), dice.pick(SHOPS)].map((shop) => shop.trim().toLowerCase()) : [],
    purchases: dice.chance(0.4) ? [`t${dice.below(count)}`, `t${dice.below(count)}`] : [],
    ...(dice.chance(0.8) && { target: dice.pick(targets) }), ...(dice.chance(0.3) && { everything: true }),
    ...(dice.chance(0.5) && { kind: dice.pick([["Food"], ["Fun", "Games"]]), need: dice.pick(["Need", "Want"]) }), unsure: dice.chance(0.2),
  });
  return {
    groups: Array.from({ length: 1 + dice.below(4) }, group),
    links: dice.chance(0.4) ? [[`t${dice.below(count / 2)}`, `t${count / 2 + dice.below(count / 2)}`]] : [],
    linkTransfers: dice.chance(0.4),
    names: dice.chance(0.3) ? [{ shop: "coffee bar", name: "The Coffee Bar" }] : [],
  };
}

describe("changing many purchases at once", () => {
  for (const seed of [11, 12, 13, 17, 27, 31]) {
    test(`does what one by one would, tells the page, and can be taken back, ${seed}`, async () => {
      makePlan();
      const dice = createDice(seed);
      const { me, state } = await person(makeLog(dice, 120), dice);
      let revision = state.revision;
      for (let round = 0; round < 6; round += 1) {
        const before = await reload(me);
        const change = makeChange(dice, 120);
        let expected = before.spending!;
        const local = createLocalBooks(() => ({ state: before.currentPlan!, spending: expected, updateSpending: (next: SpendingLog) => { expected = next; } }) as unknown as BudgetContextType);
        const plans = [await local.prepare(change), await database.asUser(me, (db, space) => prepareChange(db, space, change))];
        const [one, other] = plans.map(({ groups, moves, ...rest }) => ({ ...rest, moves: moves.count, groups: groups.map(({ purchases, shops }) => ({ purchases, shops })) }));
        try {
          expect(other).toEqual(one);
          const left = await local.carryOut(change, "").catch(() => null);
          const id = crypto.randomUUID();
          const carryOut = () => database.asUser(me, (db, space) => carryOutChange(db, space, { id, revision, change, loaded: ALL }));
          if (toEqual(expected, before.spending!)) {
            expect(carryOut()).rejects.toThrow("already");
            continue;
          }
          const done = await carryOut();
          const after = await reload(me);
          expect(toComparable(after.spending!)).toEqual(toComparable(expected));
          expect(done.left).toEqual(left!);
          expect(toComparable(applyDelta(before.spending!, done.delta))).toEqual(toComparable(after.spending!));
          revision = done.revision;

          const flip = (isUndo: boolean) => database.asUser(me, (db, space) => undoChanges(db, space, { changes: [id], isUndo, revision, loaded: ALL }));
          const undone = await flip(true);
          expect(undone.kept).toBe(0);
          expect(toComparable((await reload(me)).spending!)).toEqual(toComparable(before.spending!));
          expect(toComparable(applyDelta(after.spending!, undone.delta))).toEqual(toComparable(before.spending!));
          revision = undone.revision;
          revision = (await flip(false)).revision;
          expect(toComparable((await reload(me)).spending!)).toEqual(toComparable(after.spending!));
        } catch (problem) {
          console.error("Change", round, JSON.stringify(change));
          throw problem;
        }
      }
    }, 30_000);
  }
});

const toEqual = (one: SpendingLog, other: SpendingLog) => Bun.deepEquals(toComparable(one), toComparable(other));

describe("when things don’t go as planned", () => {
  const line = (id: string, label: string, rest: Partial<Transaction> = {}): Transaction => ({ id, label, amount: 10, date: "2026-05-04", ...rest });
  const some = (...transactions: Transaction[]): SpendingLog => ({ ...EMPTY_SPENDING, transactions });
  const sortInto = (target: string, ...shops: string[]): Change => ({ groups: [{ shops, purchases: [], target, unsure: false }], links: [], linkTransfers: false, names: [] });
  const change = (me: string, revision: number, wanted: Change, id: string = crypto.randomUUID(), wrap = (db: Db) => db) =>
    database.asUser(me, async (db, space) => ({ id, ...await carryOutChange(wrap(db), space, { id, revision, change: wanted, loaded: ALL }) }));
  const undo = (me: string, revision: number, ...changes: string[]) =>
    database.asUser(me, (db, space) => undoChanges(db, space, { changes, isUndo: true, revision, loaded: ALL }));
  const targets = async (me: string) => Object.fromEntries((await reload(me)).spending!.transactions.map(({ id, target }) => [id, target]));
  const save = async (me: string, change: (log: SpendingLog) => SpendingLog) => {
    const { revision, spending } = await reload(me);
    return database.asUser(me, (db, space) => saveState(db, space, { spending: change(spending!) }, { revision, today: TODAY }));
  };

  test("nobody can see, change or undo what is someone else’s", async () => {
    makePlan();
    const mine = await person(some(line("a", "Coffee Bar")));
    const shared = (await reload(mine.me)).spending!.transactions[0].id;
    const done = await change(mine.me, mine.state.revision, sortInto("food", "coffee bar"));
    makePlan();
    const theirs = await person(some(line("b", "Coffee Bar")));
    const asThem = <Result>(work: (db: Db, space: string) => Promise<Result>) => database.asUser(theirs.me, work);
    const mySpace = await database.asUser(mine.me, async (_, space) => space);
    expect((await asThem((db, space) => look(db, space, { queries: [{}], today: TODAY }))).total).toBe(1);
    // Even when told to look in the wrong place, the database only shows what's theirs
    expect((await asThem((db) => look(db, mySpace, { queries: [{}], today: TODAY }))).total).toBe(1);
    await expect(change(theirs.me, theirs.state.revision, { groups: [{ shops: [], purchases: [toUuid(shared, mySpace)], target: "food", unsure: false }], links: [], linkTransfers: false, names: [] }))
      .rejects.toThrow("already");
    expect(await undo(theirs.me, theirs.state.revision, done.id)).toMatchObject({ isGone: true, revision: theirs.state.revision });
    expect(await targets(mine.me)).toEqual({ a: "food" });
    expect(await asThem((db) => db.query("select * from purchase_changes union all select space_id, change_id, now(), now(), true, before, after from purchase_change_rows"))).toEqual([]);
  });

  test("a change from before somebody else’s doesn’t go in", async () => {
    makePlan();
    const { me, state } = await person(some(line("a", "Coffee Bar"), line("b", "Dentist")));
    await save(me, (log) => ({ ...log, transactions: log.transactions.map((one) => (one.id === "b" ? { ...one, target: "bar" } : one)) }));
    await expect(change(me, state.revision, sortInto("food", "coffee bar"))).rejects.toThrow(RevisionConflict);
    expect(await targets(me)).toEqual({ a: undefined, b: "bar" });
  });

  test("asking twice does it once", async () => {
    makePlan();
    const { me, state } = await person(some(line("a", "Coffee Bar"), line("b", "Coffee Bar"), line("c", "Dentist")));
    const first = await change(me, state.revision, sortInto("food", "coffee bar"));
    const again = await change(me, state.revision, sortInto("food", "coffee bar"), first.id);
    expect(again).toEqual(first);
    // Once more, after somebody else saved: the page is told that it missed something
    await save(me, (log) => ({ ...log, transactions: log.transactions.filter(({ id }) => id !== "c") }));
    expect(await change(me, state.revision, sortInto("food", "coffee bar"), first.id)).toMatchObject({ before: null, counts: { sorted: 2 } });
    const { revision } = await reload(me);
    const undone = await undo(me, revision, first.id);
    expect(undone).toMatchObject({ kept: 0, before: revision, revision: revision + 1 });
    expect(await undo(me, revision, first.id)).toMatchObject({ kept: 0, before: null, revision: revision + 1 });
    expect(await targets(me)).toEqual({ a: undefined, b: undefined });
  });

  test("when it breaks off halfway, nothing happened", async () => {
    makePlan();
    const { me, state } = await person(some(line("a", "Coffee Bar")));
    const before = await reload(me);
    for (const part of ["insert into tags", "update merchants", "update plans", "set outcome"]) {
      const breaking = (db: Db): Db => ({ query: (sql, values) => sql.includes(part) ? Promise.reject(new Error("The line went dead")) : db.query(sql, values) });
      const wanted = { ...sortInto("food", "coffee bar") };
      wanted.groups[0].kind = ["Food"];
      await expect(change(me, state.revision, wanted, undefined, breaking)).rejects.toThrow("The line went dead");
      expect(await reload(me)).toEqual(before);
      expect(await database.asUser(me, (db) => db.query("select 1 from purchase_changes"))).toEqual([]);
    }
  });

  test("undoing leaves alone what was changed since, on any device", async () => {
    makePlan();
    const { me, state } = await person(some(line("a", "Coffee Bar"), line("b", "Coffee Bar"), line("c", "Coffee Bar"), line("d", "Dentist")));
    const done = await change(me, state.revision, sortInto("food", "coffee bar", "dentist"));
    await save(me, (log) => ({
      ...log, rules: { ...log.rules, dentist: "bar" },
      transactions: log.transactions.filter(({ id }) => id !== "c").map((one) => (one.id === "b" ? { ...one, target: "eating" } : one)),
    }));
    const undone = await undo(me, (await reload(me)).revision, done.id);
    // One sorted elsewhere, one removed and one rule
    expect(undone.kept).toBe(3);
    expect(await targets(me)).toEqual({ a: undefined, b: "eating", d: undefined });
    expect((await reload(me)).spending!.rules).toEqual({ dentist: "bar" });
  });

  test("several changes go back as one, also when a place is gone by then", async () => {
    makePlan();
    const { me, state } = await person(some(line("a", "Coffee Bar", { target: "bar" }), line("b", "Dentist")));
    const one = await change(me, state.revision, { ...sortInto("food", "coffee bar", "dentist") });
    const two = await change(me, one.revision, { ...sortInto("eating", "coffee bar") });
    const undone = await undo(me, two.revision, one.id, two.id);
    expect(undone).toMatchObject({ kept: 0, isGone: false });
    expect(await targets(me)).toEqual({ a: "bar", b: undefined });
    await database.asUser(me, (db, space) => db.query("delete from plan_items where id = $1", [toUuid("food", space)]));
    const redone = await database.asUser(me, (db, space) => undoChanges(db, space, { changes: [one.id], isUndo: false, revision: undone.revision, loaded: ALL }));
    expect(redone.kept).toBeGreaterThan(0);
    expect(await targets(me)).toEqual({ a: "bar", b: undefined });
  });

  test("what was there before is kept for a week and then forgotten", async () => {
    makePlan();
    const { me, state } = await person(some(line("a", "Coffee Bar"), line("b", "Dentist")));
    const old = await change(me, state.revision, sortInto("food", "coffee bar"));
    await database.asSystem((db) => db.query("update purchase_changes set expires_at = now() - interval '1 minute' where id = $1", [old.id]));
    const next = await change(me, old.revision, sortInto("food", "dentist"));
    expect(await undo(me, next.revision, old.id)).toMatchObject({ isGone: true, revision: next.revision });
    expect(await database.asUser(me, (db) => db.query("select change_id from purchase_change_rows"))).toEqual([{ change_id: next.id }]);
  });

  test("what someone moved by hand stays, unless all of it was meant", async () => {
    makePlan();
    const { me, state } = await person(some(line("a", "Coffee Bar"), line("b", "COFFEE BAR 77")));
    const first = await change(me, state.revision, sortInto("food", "coffee bar"));
    expect(Object.values(await targets(me))).toEqual(["food", "food"]);
    await save(me, (log) => ({ ...log, transactions: log.transactions.map((one) => (one.id === "a" ? { ...one, target: "eating" } : one)) }));
    const { revision } = await reload(me);
    expect(revision).toBeGreaterThan(first.revision);
    const moved = await change(me, revision, sortInto("bar", "coffee bar"));
    expect(moved.counts.sorted).toBe(1);
    expect((await targets(me)).a).toBe("eating");
    const all = sortInto("bar", "coffee bar");
    all.groups[0].everything = true;
    await change(me, moved.revision, all);
    expect(Object.values(await targets(me))).toEqual(["bar", "bar"]);
  });

  test("only months that are on the page are told about", async () => {
    makePlan();
    const { me, state } = await person(some(line("a", "Coffee Bar"), line("b", "Coffee Bar", { date: "2026-07-01" }), line("c", "Coffee Bar", { date: "2026-08-01" })));
    const { delta, counts } = await database.asUser(me, (db, space) =>
      carryOutChange(db, space, { id: crypto.randomUUID(), revision: state.revision, change: sortInto("food", "coffee bar"), loaded: { months: ["2026-07"], ids: ["c"] } }));
    expect(counts.sorted).toBe(3);
    expect(delta.rows.flatMap(({ ids }) => ids).sort()).toEqual(["b", "c"]);
  });

  test("only known questions get through", () => {
    const good = { do: "look", queries: [{ group: "shop", text: "'; drop table transactions; --" }], today: TODAY };
    expect(bookRequest.safeParse(good).success).toBe(true);
    for (const bad of [
      { do: "sql", query: "select 1" }, { ...good, queries: [{ group: "1; drop table transactions" }] }, { ...good, today: "now()" },
      { ...good, queries: Array.from({ length: 9 }, () => ({})) }, { do: "undo", changes: ["1"], isUndo: true, revision: 1, loaded: ALL },
    ]) expect(bookRequest.safeParse(bad).success).toBe(false);
  });
});
