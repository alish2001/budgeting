import type { BudgetPlan } from "@/types/budget";
import { createId, isTransferCategory } from "@/lib/budget-plan";
import {
  CATEGORY_SEPARATOR,
  createResolver,
  getTransferAccount,
  isCardPayment,
  isTransferTarget,
  NOT_SPENDING,
  TRANSFER,
  type SpendingLog,
  type Transaction,
} from "@/lib/spending";

/**
 * Moves between someone's own accounts. Each side is a line on its own account; the two
 * are one move when they share a `link`.
 */

/** Banks can take a few days to show the other side. */
const MAX_DAYS_APART = 5;
const dayNumber = (date: string) => Date.parse(date) / 86_400_000;
const toCents = (amount: number) => Math.round(amount * 100);

const MOVE = /\b(?:transfer|tfr|trsf|xfer|virement)\b/i;
/** These go to other people as often as not. */
export const E_TRANSFER = /\be[\s-]?(?:transfer|tfr|trsf)|etransfer|interac/i;
export const looksLikeMove = (label: string) => isCardPayment(label) || (MOVE.test(label) && !E_TRANSFER.test(label));

/** One line, as far as finding its other side goes. */
export interface Side {
  id: string;
  date: string;
  label: string;
  amount: number;
  account?: string | null;
  /** Marked as a transfer already. */
  isTransfer: boolean;
  /** Neither the source nor the person said what it is. */
  isOpen: boolean;
  /** Wasn't looked at before. */
  isNew: boolean;
}

/**
 * Finds the two sides of a move: the same amount, out of one account and into another
 * within days. Money that matches by chance isn't a move, so one side has to say it is,
 * and anything sorted as something else is left alone.
 */
export function pairTransfers(sides: Side[]): [Side, Side][] {
  const usable = sides.filter((side) => side.account && toCents(side.amount) !== 0 && (side.isTransfer || side.isOpen));
  const incoming = new Map<number, Side[]>();
  for (const side of usable) {
    if (side.amount < 0) incoming.set(-toCents(side.amount), [...(incoming.get(-toCents(side.amount)) ?? []), side]);
  }
  const found: { pair: [Side, Side]; distance: number }[] = [];
  for (const out of usable) {
    if (out.amount < 0) continue;
    for (const into of incoming.get(toCents(out.amount)) ?? []) {
      const days = Math.abs(dayNumber(out.date) - dayNumber(into.date));
      const isMove = [out, into].some((side) => side.isTransfer || looksLikeMove(side.label));
      if (out.account === into.account || days > MAX_DAYS_APART || !isMove || !(out.isNew || into.isNew)) continue;
      // Two that both say so are surer than one.
      found.push({ pair: [out, into], distance: days + (out.isTransfer && into.isTransfer ? 0 : 0.5) });
    }
  }
  const used = new Set<Side>();
  return found
    .sort((a, b) => a.distance - b.distance)
    .flatMap(({ pair }) => {
      if (pair.some((side) => used.has(side))) return [];
      pair.forEach((side) => used.add(side));
      return [pair];
    });
}

/** Links what an import brought in to its other side. */
export function linkNewTransfers(log: SpendingLog, isNew: (id: string) => boolean): SpendingLog {
  const transactions = dropLoneLinks(log.transactions);
  const pairs = pairTransfers(
    transactions.filter(({ link }) => !link).map((transaction) => ({
      ...transaction,
      isTransfer: isTransferTarget(transaction.target),
      isOpen: !transaction.category && (transaction.target === undefined || transaction.target === NOT_SPENDING),
      isNew: isNew(transaction.id),
    })),
  );
  if (pairs.length === 0) return { ...log, transactions };
  const links = new Map(pairs.flatMap(([out, into]) => {
    const link = createId();
    return [[out.id, link], [into.id, link]] as const;
  }));
  return {
    ...log,
    transactions: transactions.map((transaction) => {
      const link = links.get(transaction.id);
      return link ? { ...transaction, link, target: asTransfer(transaction.target) } : transaction;
    }),
  };
}

const asTransfer = (target: string | undefined) => (isTransferTarget(target) ? target : TRANSFER);

function withoutLink(transaction: Transaction): Transaction {
  const next = { ...transaction };
  delete next.link;
  return next;
}

function countLinks(transactions: Transaction[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { link } of transactions) if (link) counts.set(link, (counts.get(link) ?? 0) + 1);
  return counts;
}

/**
 * A link that only one line is left on says nothing. With `before`, a line that was alone
 * there already keeps its link: its other side can be in a month that isn't loaded.
 */
export function dropLoneLinks(transactions: Transaction[], before?: Transaction[]): Transaction[] {
  const counts = countLinks(transactions);
  if (![...counts.values()].includes(1)) return transactions;
  const earlier = before && countLinks(before);
  return transactions.map((transaction) => {
    if (!transaction.link || counts.get(transaction.link)! > 1 || earlier?.get(transaction.link) === 1) return transaction;
    return withoutLink(transaction);
  });
}

/** Makes these lines one move. Whatever they were linked with before is let go. */
export function linkTransactions(log: SpendingLog, ids: string[]): SpendingLog {
  const chosen = new Set(ids);
  if (chosen.size < 2) return log;
  const link = createId();
  return {
    ...log,
    transactions: dropLoneLinks(
      log.transactions.map((transaction) =>
        chosen.has(transaction.id) ? { ...transaction, link, target: asTransfer(transaction.target) } : transaction,
      ),
      log.transactions,
    ),
  };
}

/** Takes a move apart. Its sides are still transfers. */
export function unlinkTransaction(log: SpendingLog, id: string): SpendingLog {
  const link = log.transactions.find((transaction) => transaction.id === id)?.link;
  if (!link) return log;
  return {
    ...log,
    transactions: log.transactions.map((transaction) => {
      return transaction.link === link ? withoutLink(transaction) : transaction;
    }),
  };
}

const MAX_SUGGESTIONS = 5;

/** What could be the other side of this one, closest first. The person decides, so it looks further than an import. */
export function findOtherSides(log: SpendingLog, transaction: Transaction): Transaction[] {
  const daysFrom = ({ date }: Transaction) => Math.abs(dayNumber(date) - dayNumber(transaction.date));
  return log.transactions
    .filter(
      (other) =>
        other.id !== transaction.id &&
        !other.link &&
        toCents(other.amount) === -toCents(transaction.amount) &&
        toCents(other.amount) !== 0 &&
        !(other.account && other.account === transaction.account) &&
        daysFrom(other) <= MAX_DAYS_APART * 2,
    )
    .sort((a, b) => daysFrom(a) - daysFrom(b))
    .slice(0, MAX_SUGGESTIONS);
}

export interface NamedAccount {
  id: string;
  name: string;
}

/** Everything in the plan that money can move to or from: debts first, as that is where payments go. */
export function getOwnAccounts(plan: BudgetPlan): NamedAccount[] {
  return [
    ...plan.budgetItems.filter(({ debt }) => debt),
    ...(plan.settings.assets ?? []).filter(({ kind }) => kind === "cash" || kind === "invested" || kind === "retirement"),
  ].map(({ id, label }) => ({ id, name: label }));
}

/** A transfer that counts, because the plan has a payment for the debt it went to. */
export interface DebtPayment {
  itemId: string;
  categoryId: string | null;
  /** What's left of it after paying for charges that count by themselves. */
  amount: number;
}

/**
 * Transfers that pay down a debt with a planned payment, by the id of the line the money
 * left on. What was charged to that debt in the meantime counts already, so a payment
 * covers that first and only the rest counts: nothing is ever counted twice.
 */
export function getDebtPayments(plan: BudgetPlan, log: SpendingLog): Map<string, DebtPayment> {
  const payments = new Map<string, DebtPayment>();
  // A card cleared every statement plans for its purchases, not for paying it.
  const debts = plan.budgetItems.filter(
    ({ debt, amount, categoryId }) =>
      debt && amount > 0 && debt.repayment?.kind !== "statement" && !isTransferCategory(plan, categoryId),
  );
  if (debts.length === 0) return payments;

  const byId = new Map(debts.map((debt) => [debt.id, debt]));
  const byName = new Map(debts.map((debt) => [debt.label.trim().toLowerCase(), debt]));
  // Opening a saved plan gives its debts new ids, so the name counts too.
  const debtOf = (account: string | undefined) =>
    account ? (byId.get(account) ?? byName.get(log.accounts?.[account]?.trim().toLowerCase() ?? "")) : undefined;
  const resolve = createResolver(plan, log);
  const arrivals = new Map(log.transactions.flatMap(({ link, amount, account }) => (link && amount < 0 && account ? [[link, account] as const] : [])));

  const charged = new Map<string, number>();
  // On the same day, charges come before the payment.
  const isOnDebt = ({ account }: Transaction) => (debtOf(account) ? 1 : 0);
  const inOrder = [...log.transactions].sort((a, b) => a.date.localeCompare(b.date) || isOnDebt(b) - isOnDebt(a));
  for (const { id, target, account, link, amount } of inOrder) {
    const isLeftOut = target === NOT_SPENDING;
    const isMove = !isLeftOut && resolve(target) === NOT_SPENDING;
    const to = getTransferAccount(target) ?? (link && arrivals.get(link));
    const own = debtOf(account);
    // Money drawn from it counts where it's spent, so paying it back doesn't.
    if (own && !isLeftOut && (!isMove || (amount > 0 && to))) {
      charged.set(own.id, Math.max(0, (charged.get(own.id) ?? 0) + toCents(amount)));
    }
    const debt = isMove && amount > 0 ? debtOf(to) : undefined;
    if (!debt || debt === own) continue;
    const covered = Math.min(charged.get(debt.id) ?? 0, toCents(amount));
    charged.set(debt.id, (charged.get(debt.id) ?? 0) - covered);
    const rest = toCents(amount) - covered;
    if (rest > 0) payments.set(id, { itemId: debt.id, categoryId: debt.categoryId, amount: rest / 100 });
  }
  return payments;
}

/** One move, however many lines it left. */
export interface Move {
  /** The line to open: the one the money left from, when it's here. */
  transaction: Transaction;
  sides: Transaction[];
  amount: number;
  from?: string;
  to?: string;
  /** What kind of move, by its category. */
  kind?: string;
}

/** Folds transfers into moves, in the order given. One belongs to the day the money left. */
export function getMoves(plan: BudgetPlan, log: SpendingLog, transfers: Transaction[]): Move[] {
  const names = new Map([
    ...Object.entries(log.accounts ?? {}),
    ...getOwnAccounts(plan).map(({ id, name }) => [id, name] as const),
  ]);
  const nameOf = (id: string | undefined) => (id ? names.get(id) : undefined);
  const resolve = createResolver(plan, log);
  const byLink = Map.groupBy(log.transactions.filter(({ link }) => link), ({ link }) => link!);
  const kindOf = ({ target, category }: Transaction) => {
    // A transfer category of the plan's own, or else the one it was imported with.
    const own = !isTransferTarget(target) && resolve(target) === NOT_SPENDING ? log.names[target ?? ""]?.at(-1) : undefined;
    return own ?? category?.split(CATEGORY_SEPARATOR).at(-1);
  };

  const given = new Set(transfers.map(({ id }) => id));
  const seen = new Set<string>();
  return transfers.flatMap((transaction): Move[] => {
    if (seen.has(transaction.id)) return [];
    const sides = (transaction.link && byLink.get(transaction.link)) || [transaction];
    sides.forEach(({ id }) => seen.add(id));
    const largest = (sign: 1 | -1) =>
      sides.filter(({ amount }) => amount * sign > 0).sort((a, b) => (b.amount - a.amount) * sign)[0];
    const [out, into] = [largest(1), largest(-1)];
    const main = out ?? into ?? transaction;
    if (!given.has(main.id)) return [];
    const other = nameOf(getTransferAccount(main.target));
    return [{
      transaction: main,
      sides,
      amount: Math.abs(main.amount),
      from: nameOf(out?.account) ?? (out ? undefined : other),
      to: nameOf(into?.account) ?? (into && out ? nameOf(getTransferAccount(out.target)) : out ? other : undefined),
      kind: sides.map(kindOf).find(Boolean),
    }];
  });
}
