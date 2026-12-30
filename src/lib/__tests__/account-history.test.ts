import { describe, expect, test } from "bun:test";
import { createHistory, historyReducer, type HistoryState } from "@/lib/budget-context";
import { createDefaultPlan } from "@/lib/budget-plan";
import { applyDelta, type PurchaseDelta } from "@/lib/purchase-delta";
import { EMPTY_SPENDING, type SpendingLog, type Transaction } from "@/lib/spending";
import { isEmptyPatch, spendingPatch } from "@/lib/spending-patch";

const line = (id: string, target?: string): Transaction => ({ id, label: `Shop ${id}`, amount: 5, date: "2026-12-01", ...(target && { target }) });
const start: SpendingLog = { ...EMPTY_SPENDING, transactions: [line("a"), line("b"), line("c", "old")] };
const goTo = (target: string | null, ...ids: string[]): PurchaseDelta => ({ rows: [{ ids, target, link: null }], names: {}, rules: { shop: target } });
type Action = Parameters<typeof historyReducer>[1];
const play = (state: HistoryState, ...actions: Action[]) => actions.reduce(historyReducer, state);
const open = () => createHistory({ currentPlan: createDefaultPlan(), savedBudgets: [], revision: 0, spending: start });
const changed = (id: string, delta: PurchaseDelta, from: SpendingLog): Action => ({ type: "ACCOUNT_CHANGE", id, label: "Sorted", from, delta });
const targets = ({ store }: HistoryState) => store.spending!.transactions.map(({ target }) => target);
const settle = (state: HistoryState, delta: PurchaseDelta | null, message?: string): Action => ({ type: "SETTLE", owed: state.owed[0], delta, message });

describe("changes the account made by itself", () => {
  test("show up, go back and come again in one step each, and the account hears about both", () => {
    const after = play(open(), changed("1", goTo("food", "a", "b"), start));
    expect(targets(after)).toEqual(["food", "food", "old"]);
    expect(after.owed).toEqual([]);
    const undone = play(after, { type: "UNDO" });
    expect(targets(undone)).toEqual([undefined, undefined, "old"]);
    expect(undone.owed).toMatchObject([{ changes: ["1"], isUndo: true }]);
    const settled = play(undone, settle(undone, goTo(null, "a", "b")));
    // Nothing is different from what the page showed already
    expect(settled.store.spending!.transactions).toEqual(start.transactions);
    expect(settled.owed).toEqual([]);
    const redone = play(settled, { type: "REDO" });
    expect(targets(redone)).toEqual(["food", "food", "old"]);
    expect(redone.owed).toMatchObject([{ changes: ["1"], isUndo: false }]);
  });

  test("are one step with everything else of the same request, plan included", () => {
    let state = play(open(), { type: "BEGIN_RUN", id: "run", label: "Tidy up" });
    state = play(state, { type: "ADD_BUDGET_ITEM", item: { id: "food", label: "Food", amount: 10, categoryId: null, sortOrder: 0 } });
    state = play(state, changed("1", goTo("food", "a"), state.store.spending!));
    state = play(state, { type: "UPDATE_SPENDING", spending: { ...state.store.spending!, transactions: state.store.spending!.transactions.filter(({ id }) => id !== "c") }, label: "", announce: false });
    state = play(state, changed("2", goTo("fun", "b"), state.store.spending!), { type: "END_RUN" });
    expect(state.past).toHaveLength(1);
    expect(state.past[0]).toMatchObject({ label: "Tidy up", runId: "run", changes: ["1", "2"] });
    const undone = play(state, { type: "UNDO" });
    expect(undone.store.currentPlan.budgetItems).toEqual([]);
    expect(undone.store.spending).toEqual(start);
    expect(undone.owed[0].changes).toEqual(["1", "2"]);
  });

  test("leave alone what was changed here in the meantime", () => {
    const edited = play(open(), { type: "UPDATE_SPENDING", spending: { ...start, transactions: [line("a", "mine"), ...start.transactions.slice(1)] }, label: "", announce: false });
    expect(targets(play(edited, changed("1", goTo("food", "a", "b"), start)))).toEqual(["mine", "food", "old"]);
  });

  test("follow the account where it kept something newer, also in older steps", () => {
    const after = play(open(), { type: "UPDATE_SPENDING", spending: { ...start, transactions: [...start.transactions.slice(0, 2), line("c", "new")] }, label: "", announce: false });
    const changedToo = play(after, changed("1", goTo("food", "a", "b"), after.store.spending!));
    const undone = play(changedToo, { type: "UNDO" });
    const settled = play(undone, settle(undone, { rows: [{ ids: ["a"], target: null, link: null }, { ids: ["b"], target: "elsewhere", link: null }], names: {}, rules: {} }, "1 changed again since"));
    expect(targets(settled)).toEqual([undefined, "elsewhere", "new"]);
    expect(settled.notice).toMatchObject({ message: "1 changed again since", canUndo: false });
    // Undoing the edit before it doesn't bring back what the account no longer has
    expect(targets(play(settled, { type: "UNDO" }))).toEqual([undefined, "elsewhere", "old"]);
  });

  test("come back when the account can’t undo them any more", () => {
    const undone = play(open(), changed("1", goTo("food", "a", "b"), start), { type: "UNDO" });
    expect(targets(play(undone, settle(undone, null, "Too long ago")))).toEqual(["food", "food", "old"]);
  });

  test("a month that is loaded in between knows the truth too", () => {
    const undone = play(open(), changed("1", goTo("food", "a", "b", "z"), start), { type: "UNDO" });
    const { store } = undone;
    const more = play(undone, { type: "HYDRATE", extend: true, storeState: { ...store, spending: { ...store.spending!, transactions: [...store.spending!.transactions, line("z", "food")] } } });
    expect(targets(play(more, settle(more, goTo(null, "a", "b", "z"))))).toEqual([undefined, undefined, "old", undefined]);
  });

  test("nothing is sent back to the account for them", () => {
    const delta = goTo("food", "a", "b");
    const { store } = play(open(), changed("1", { ...delta, names: { food: ["Food"] } }, start));
    expect(isEmptyPatch(spendingPatch(applyDelta(start, { ...delta, names: { food: ["Food"] } }), store.spending!))).toBe(true);
    expect(isEmptyPatch(spendingPatch({ ...start, names: { food: ["Food"] } }, start))).toBe(true);
  });
});
