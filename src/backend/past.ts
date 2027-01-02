import { z } from "zod";
import { insertRows, type Database, type Db } from "@/backend/db";
import type { AssetRef } from "@/backend/imports/batch";
import { findAssets } from "@/backend/imports/write";
import { loadState, readIds, recordPlanHistory } from "@/backend/plan-store";
import { refreshEstimates } from "@/backend/prices/estimates";
import { regularPayment, toDay, toTime } from "@/lib/loan-history";
import { PastProblem } from "@/lib/past-problem";
import type { BudgetPlan } from "@/types/budget";

/**
 * What a person says happened, as opposed to what a bank feed knows: something bought and
 * maybe sold, a loan and how it really went, shares bought and sold. Each can be read back
 * the way it was typed, so it can be changed later.
 */

const day = z.string().regex(/^(19|20)\d{2}-\d{2}-\d{2}$/).refine((text) => !Number.isNaN(Date.parse(text)));
const money = z.number().finite().min(0).max(1e12);
const name = z.string().trim().min(1).max(120);

const loanEvent = z.discriminatedUnion("kind", [
  /** Paid on top of the payments. */
  z.object({ kind: z.literal("extra"), on: day, amount: money }),
  /** Everything that was left, in one go. */
  z.object({ kind: z.literal("payoff"), on: day }),
  z.object({ kind: z.literal("borrowed"), on: day, amount: money }),
  /** What a statement or credit report says was owed that day. */
  z.object({ kind: z.literal("owed"), on: day, amount: money }),
  z.object({ kind: z.literal("rate"), on: day, amount: z.number().min(0).max(100) }),
  z.object({ kind: z.literal("payment"), on: day, amount: money, perYear: z.number().int().optional() }),
]);
const loan = z.object({
  /** A line of credit has no regular payment: it goes up and down as it's used. */
  isLine: z.boolean(),
  principal: money.positive(),
  down: money.nullable(),
  annualRate: z.number().min(0).max(100),
  months: z.number().int().min(1).max(600).nullable(),
  /** Null to work it out from the months. */
  payment: money.nullable(),
  perYear: z.union([z.literal(12), z.literal(24), z.literal(26), z.literal(52)]),
  events: z.array(loanEvent).max(400),
}).refine(({ isLine, months, payment }) => isLine || months !== null || payment !== null);

/** How the plan pays for a loan: with a line it has already, or a new one in a category. */
const planChoice = z.union([
  z.object({ itemId: z.string().min(1).max(200) }),
  z.object({ categoryId: z.string().min(1).max(200).nullable() }),
]);

const thing = z.object({
  type: z.literal("thing"),
  /** The one to change. Left out for something new. */
  accountId: z.uuid().optional(),
  kind: z.enum(["property", "vehicle", "other"]),
  name,
  boughtOn: day,
  price: money,
  worthNow: money.nullable(),
  sold: z.object({ on: day, price: money }).nullable(),
  loan: loan.nullable(),
  /** A loan that's listed by itself already, and turns out to be for this. */
  loanAccountId: z.uuid().optional(),
  plan: planChoice.optional(),
});
const borrowing = z.object({ type: z.literal("loan"), accountId: z.uuid().optional(), name, startedOn: day, loan, plan: planChoice.optional() });
const shares = z.object({
  type: z.literal("shares"),
  accountId: z.uuid().optional(),
  assetId: z.uuid().optional(),
  kind: z.enum(["stock", "crypto"]),
  symbol: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9.-]{0,14}$/),
  /** What it's called, which tells apart two with one ticker. */
  name: z.string().trim().max(120),
  /** Where it's held. */
  account: z.string().trim().max(120),
  /** What the prices are in. For a stock it's also which country it trades in. */
  currency: z.enum(["USD", "CAD"]),
  priceNow: money.nullable(),
  trades: z.array(z.object({ on: day, units: z.number().finite().min(-1e12).max(1e12), price: money.nullable() })).min(1).max(1000),
});
export const pastInput = z.discriminatedUnion("type", [thing, borrowing, shares]);

export type Past = z.infer<typeof pastInput>;
export type PastThing = z.infer<typeof thing>;
export type PastLoan = z.infer<typeof loan>;
export type LoanEvent = z.infer<typeof loanEvent>;
export type PastShares = z.infer<typeof shares>;
export interface PastRef {
  accountId: string;
  assetId: string;
}

/** The day is already tomorrow somewhere, and the server doesn't know where the person is. */
const isAhead = (on: string, today: string) => on > toDay(toTime(today) + 86_400_000);

const sayDay = (on: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(toTime(on)));

/** Home, car or thing: what its price usually does in a year. */
const USUAL_CHANGE = { property: 3.1, vehicle: -15, other: 2.1 };
const GROWTH_KIND = { property: 2, vehicle: 12, other: 12 };

/** Coins that everybody types by ticker, by CoinGecko's id, which is what imports call them. */
const COINS: Record<string, [id: string, name: string]> = {
  BTC: ["bitcoin", "Bitcoin"], ETH: ["ethereum", "Ethereum"], SOL: ["solana", "Solana"], XRP: ["ripple", "XRP"],
  ADA: ["cardano", "Cardano"], DOGE: ["dogecoin", "Dogecoin"], LTC: ["litecoin", "Litecoin"], DOT: ["polkadot", "Polkadot"],
  LINK: ["chainlink", "Chainlink"], BNB: ["binancecoin", "BNB"], USDC: ["usd-coin", "USDC"], USDT: ["tether", "Tether"],
};

/** Adds or changes one, then works out everything that follows from it. */
export async function savePast(database: Database, userId: string, input: unknown, today: string): Promise<void> {
  const read = pastInput.safeParse(input);
  if (!read.success) throw new PastProblem("Something in there can’t be right. Check the dates and amounts.");
  const past = read.data;
  let assetId = "";
  if (past.type === "shares") assetId = await findShares(database, userId, past);
  await database.asUser(userId, async (db, spaceId) => {
    if (past.type === "shares") {
      await saveShares(db, spaceId, past, assetId, today);
      return finish(db, today);
    }
    const loanId = past.type === "thing"
      ? await saveThing(db, spaceId, past, today)
      : await saveLoan(db, spaceId, past.loan, { accountId: past.accountId, name: past.name, startedOn: past.startedOn, compounds: 12 }, today);
    await finish(db, today);
    if (loanId && past.plan) await payFromPlan(db, spaceId, loanId, past.plan, today);
  });
}

/** Takes one out again. An account that a source keeps feeding stays, without what was added to it. */
export async function removePast(database: Database, userId: string, input: unknown, today: string): Promise<void> {
  const { accountId, assetId } = z.object({ accountId: z.uuid(), assetId: z.uuid() }).parse(input);
  await database.asUser(userId, async (db, spaceId) => {
    const past = await readPast(db, { accountId, assetId });
    if (!past) return;
    if (past.type === "thing") {
      for (const { account_id } of await db.query<{ account_id: string }>("select account_id from loan_terms where secured_by = $1", [assetId])) await removeLoan(db, account_id);
      if (await isFed(db, accountId)) await turnIntoAmount(db, spaceId, accountId, assetId, past.sold !== null);
      else await db.query("delete from accounts where id = $1", [accountId]);
      await db.query("delete from assets where id = $1", [assetId]);
    } else if (past.type === "loan") {
      await removeLoan(db, accountId);
    } else {
      await db.query("delete from transactions where account_id = $1 and asset_id = $2 and kind = 'trade'", [accountId, assetId]);
      await writeTradePrices(db, assetId);
      await db.query(
        `delete from own_prices where asset_id = $1
           and not exists (select 1 from transactions where asset_id = $1 union all select 1 from balances where asset_id = $1)`, [assetId]);
      if (!(await isFed(db, accountId))) {
        await db.query(
          `delete from accounts a where id = $1 and not exists (select 1 from transactions where account_id = a.id)
             and not exists (select 1 from balances where account_id = a.id)`, [accountId]);
      }
    }
    await finish(db, today);
  });
}

async function finish(db: Db, today: string) {
  await refreshEstimates(db, today);
  // A loan that's gone leaves the plan the day it was paid off. A line of credit can be used again.
  await db.query(`
    update accounts a set closed_on = last.on_date
    from loan_terms l
    cross join lateral (select on_date, units from balances where account_id = l.account_id order by on_date desc limit 1) last
    where l.account_id = a.id and a.closed_on is null and a.kind <> 'line_of_credit' and last.units = 0
      and not exists (select 1 from source_records r where r.account_id = a.id)`);
  // The app may hold an account that just changed or went. It has to read before it saves again.
  await db.query("update plans set revision = revision + 1 where is_current");
}

const isFed = async (db: Db, accountId: string) =>
  (await db.query("select 1 from source_records where account_id = $1 limit 1", [accountId])).length > 0;

/** Checked, as the id comes from outside: a row that isn't theirs isn't found. */
async function findAccount(db: Db, accountId: string): Promise<{ id: string; kind: string }> {
  const [found] = await db.query<{ id: string; kind: string }>("select id, kind from accounts where id = $1", [accountId]);
  if (!found) throw new PastProblem("That isn’t here any more. Reload to see what is.");
  return found;
}

const currencyOf = async (db: Db, spaceId: string) =>
  (await db.query<{ id: string; symbol: string }>(
    "select a.id, a.symbol from assets a join spaces me on me.base_currency = a.symbol where a.kind = 'currency' and me.id = $1", [spaceId]))[0];

// ---------------------------------------------------------------------------
// Homes, cars and other things
// ---------------------------------------------------------------------------

/** Returns the account of its loan, if it has one. */
async function saveThing(db: Db, spaceId: string, past: PastThing, today: string): Promise<string | null> {
  const { kind, name, boughtOn, price, worthNow, sold } = past;
  if (isAhead(boughtOn, today) || (sold && (isAhead(sold.on, today) || sold.on < boughtOn))) throw new PastProblem("Check the dates: it has to be bought before it’s sold, and neither can be in the future.");
  let accountId = past.accountId;
  let assetId: string;
  let before = name;
  if (accountId) {
    await findAccount(db, accountId);
    const known = (await findThing(db, accountId)) ?? (await turnIntoThing(db, spaceId, accountId));
    if (!known) throw new PastProblem("That isn’t here any more. Reload to see what is.");
    assetId = known.assetId;
    before = known.name;
    await db.query("update accounts set name = $2, kind = $3, opened_on = $4, closed_on = $5 where id = $1", [accountId, name, kind, boughtOn, sold?.on ?? null]);
    await db.query("update assets set name = $2, kind = $3 where id = $1", [assetId, name, kind]);
    await db.query("delete from transactions where account_id = $1 and kind in ('opening', 'trade')", [accountId]);
    // That there's one of it follows from buying it. The app or an import may have said so, or that it's gone.
    await db.query("delete from balances where account_id = $1 and asset_id = $2", [accountId, assetId]);
    await db.query("delete from balances where account_id = $1 and (on_date < $2 or on_date >= $3)", [accountId, boughtOn, sold?.on ?? "9999-12-31"]);
    await db.query("delete from prices where asset_id = $1 and (source in ('What it cost', 'Sold for') or on_date < $2 or ($3 and source = 'person'))",
      [assetId, boughtOn, worthNow === null]);
    if (worthNow !== null && worthNow !== known.worthNow) await writePrice(db, assetId, today, worthNow, "person");
    if (kind !== known.kind) await db.query("update price_rules set annual_rate = $2 where asset_id = $1", [assetId, USUAL_CHANGE[kind]]);
  } else {
    const base = await currencyOf(db, spaceId);
    [{ id: accountId }] = await db.query<{ id: string }>(
      "insert into accounts (space_id, name, kind, opened_on, closed_on) values ($1, $2, $3, $4, $5) returning id", [spaceId, name, kind, boughtOn, sold?.on ?? null]);
    [{ id: assetId }] = await db.query<{ id: string }>(
      "insert into assets (owner_id, kind, name, quote) values ($1, $2, $3, $4) returning id", [spaceId, kind, name, base.symbol]);
    if (worthNow !== null && !sold && boughtOn < today) await writePrice(db, assetId, today, worthNow, "person");
  }
  await db.query("insert into price_rules (asset_id, method, annual_rate) values ($1, 'growth', $2) on conflict do nothing", [assetId, USUAL_CHANGE[kind]]);
  const line = `insert into transactions (space_id, account_id, asset_id, on_date, units, kind, label, unit_price) values ($1, $2, $3, $4, $5, $6, $7, $8)`;
  await db.query(line, [spaceId, accountId, assetId, boughtOn, 1, "opening", `Bought ${name}`, price]);
  await writePrice(db, assetId, boughtOn, price, "What it cost");
  if (sold) {
    await db.query(line, [spaceId, accountId, assetId, sold.on, -1, "trade", `Sold ${name}`, sold.price]);
    if (sold.on > boughtOn) await writePrice(db, assetId, sold.on, sold.price, "Sold for");
  }

  const [secured] = await db.query<{ account_id: string }>("select account_id from loan_terms where secured_by = $1 limit 1", [assetId]);
  const loanId = past.loan ? (past.loanAccountId ?? secured?.account_id) : undefined;
  if (loanId && loanId !== secured?.account_id) {
    const { kind: loanKind } = await findAccount(db, loanId);
    const [taken] = await db.query("select 1 from loan_terms where account_id = $1 and secured_by is not null", [loanId]);
    if (taken || !LOAN_KINDS.includes(loanKind)) throw new PastProblem("That loan already belongs to something else.");
    if (secured) await movePayment(db, secured.account_id, loanId);
  }
  if (secured && secured.account_id !== loanId) await removeLoan(db, secured.account_id);
  if (past.loan) {
    const [called] = loanId ? await db.query<{ name: string }>("select name from accounts where id = $1", [loanId]) : [];
    return saveLoan(db, spaceId, past.loan, {
      // It follows what the thing is called, unless somebody named it.
      accountId: loanId, name: called && called.name !== `${before} loan` ? called.name : `${name} loan`, startedOn: boughtOn, securedBy: assetId,
      kind: kind === "property" ? "mortgage" : "loan", compounds: GROWTH_KIND[kind],
    }, today);
  }
  return null;
}

/**
 * A source that only knows what a home or car is worth keeps it as an amount of money. Once
 * somebody says when it was bought it becomes a thing with a price, and `refreshEstimates`
 * turns whatever the source says into prices from then on.
 */
async function turnIntoThing(db: Db, spaceId: string, accountId: string) {
  const [account] = await db.query<{ name: string; kind: string; hasOther: boolean }>(
    `select ac.name, ac.kind, exists (select 1 from balances b join assets a on a.id = b.asset_id
       where b.account_id = ac.id and (a.kind <> 'currency' or a.symbol <> me.base_currency)) as "hasOther"
     from accounts ac join spaces me on me.id = ac.space_id where ac.id = $1`, [accountId]);
  if (!account || !isThingKind(account.kind)) return null;
  if (account.hasOther) throw new PastProblem(`${account.name} is in another currency, so its past can’t be added yet.`);
  const base = await currencyOf(db, spaceId);
  const [{ id }] = await db.query<{ id: string }>(
    "insert into assets (owner_id, kind, name, quote) values ($1, $2, $3, $4) returning id", [spaceId, account.kind, account.name, base.symbol]);
  return { assetId: id, name: account.name, kind: account.kind, worthNow: null, bought: null };
}

/** Back to the amounts that its source gave. */
async function turnIntoAmount(db: Db, spaceId: string, accountId: string, assetId: string, wasSold: boolean) {
  await db.query("delete from transactions where account_id = $1 and kind in ('opening', 'trade')", [accountId]);
  await db.query("delete from balances where account_id = $1 and asset_id = $2", [accountId, assetId]);
  await db.query(
    `insert into balances (space_id, account_id, asset_id, on_date, units, source)
     select $1, $2, $3, on_date, price, source from prices where asset_id = $4 and not is_estimate and source not in ('What it cost', 'Sold for')
     on conflict do nothing`, [spaceId, accountId, (await currencyOf(db, spaceId)).id, assetId]);
  await db.query("update accounts set opened_on = null, closed_on = case when $2 then null else closed_on end where id = $1", [accountId, wasSold]);
}

/**
 * Two entries that are the same thing become one. The one a source feeds stays, or else
 * `into`, and it ends up with the past, the loan and the payment of both.
 */
export async function joinPast(database: Database, userId: string, input: unknown, today: string): Promise<void> {
  const ref = z.object({ accountId: z.uuid(), assetId: z.uuid() });
  const { from, into } = z.object({ from: ref, into: ref }).parse(input);
  await database.asUser(userId, async (db, spaceId) => {
    const [past, other] = [await readPast(db, from), await readPast(db, into)];
    if (!past || !other || past.type === "shares" || past.type !== other.type || from.accountId === into.accountId) throw new PastProblem("Those two can’t be joined.");
    const hasPast = async ({ accountId }: PastRef) => (past.type === "loan"
      ? await readLoan(db, accountId) !== null : Boolean((await findThing(db, accountId))?.bought));
    if (await hasPast(into)) throw new PastProblem("Both of them have a past already. Remove one of them instead.");
    const isFromFed = await isFed(db, from.accountId);
    if (isFromFed && await isFed(db, into.accountId)) throw new PastProblem("Both of them are kept up to date from elsewhere. Remove one of them there.");

    // Nobody said what happened to either, or the one with a past is the one to keep: then the other just goes.
    if (!isFromFed && !await hasPast(from)) {
      await movePayment(db, from.accountId, into.accountId);
      await dropEntry(db, from.accountId);
    } else if (isFromFed) {
      await movePayment(db, into.accountId, from.accountId);
      await dropEntry(db, into.accountId);
    } else if (past.type === "loan") {
      await movePayment(db, from.accountId, into.accountId);
      await dropEntry(db, from.accountId);
      // A balance that was typed is what was really owed that day.
      const owed = other.type === "loan" ? other.loan.events.filter(({ on }) => on >= past.startedOn) : [];
      await saveLoan(db, spaceId, { ...past.loan, events: [...past.loan.events, ...owed] },
        { accountId: into.accountId, name: other.name, startedOn: past.startedOn, compounds: 12 }, today);
    } else if (other.type === "thing") {
      const before = (await findThing(db, from.accountId))!;
      const target = (await findThing(db, into.accountId)) ?? (await turnIntoThing(db, spaceId, into.accountId))!;
      // Bound to it right away, or it would be made a second time below.
      await db.query("insert into transactions (space_id, account_id, asset_id, on_date, units, kind, label, unit_price) values ($1, $2, $3, $4, 1, 'opening', $5, $6)",
        [spaceId, into.accountId, target.assetId, past.boughtOn, `Bought ${other.name}`, past.price]);
      await db.query("update loan_terms set secured_by = $2 where secured_by = $1", [before.assetId, target.assetId]);
      await dropEntry(db, from.accountId);
      const isIntoFed = await isFed(db, into.accountId);
      await saveThing(db, spaceId, { ...past, accountId: into.accountId, name: other.name, kind: other.kind, worthNow: past.sold ? null : other.worthNow ?? (isIntoFed ? null : past.worthNow) }, today);
    }
    await finish(db, today);
  });
}

/** One of two that were the same. Transfers to it went to the other all along, which `movePayment` saw to. */
async function dropEntry(db: Db, accountId: string) {
  const known = await findThing(db, accountId);
  await db.query("delete from accounts where id = $1", [accountId]);
  if (known) await db.query("delete from assets where id = $1", [known.assetId]);
}

// ---------------------------------------------------------------------------
// What the plan pays
// ---------------------------------------------------------------------------

/** What a loan's regular payment comes to in a month. Null for one without. */
async function monthlyPayment(db: Db, accountId: string, today: string): Promise<number | null> {
  const [row] = await db.query<{ amount: number }>(
    `select round(payment * payments_per_year / 12, 2)::float8 as amount from loan_payments
     where account_id = $1 and starts_on <= $2 and payment > 0 order by starts_on desc limit 1`, [accountId, today]);
  return row?.amount ?? null;
}

const noteInPlan = async (db: Db, today: string) => {
  const [plan] = await db.query<{ id: string }>("select id from plans where is_current");
  if (plan) await recordPlanHistory(db, plan.id, `${today.slice(0, 7)}-01`);
};

/** A plan that set aside just the old payment sets aside the new one. Any other amount was somebody's choice. */
async function followPayment(db: Db, accountId: string, before: number | null, today: string) {
  const now = await monthlyPayment(db, accountId, today);
  if (before === null || now === null || before === now) return;
  const changed = await db.query(
    "update plan_items set monthly_amount = $2 where account_id = $1 and repayment is null and abs(monthly_amount - $3) < 0.01 returning id", [accountId, now, before]);
  if (changed.length > 0) await noteInPlan(db, today);
}

/** Gives one debt the plan line, purchases and transfers of another line or debt, and takes that line out. */
async function movePayment(db: Db, from: string, to: string) {
  await db.query(
    `insert into plan_items (id, space_id, plan_id, category_id, direction, label, monthly_amount, sort_order, account_id, repayment)
     select ac.id, i.space_id, i.plan_id, i.category_id, 'out', ac.name, i.monthly_amount, i.sort_order, ac.id, i.repayment
     from plan_items i, accounts ac where i.id = $1 and ac.id = $2 and not i.is_archived and (i.monthly_amount > 0 or i.repayment is not null)
     on conflict (id) do update set category_id = excluded.category_id, monthly_amount = excluded.monthly_amount, sort_order = excluded.sort_order,
       account_id = excluded.account_id, repayment = excluded.repayment, is_archived = false
     where plan_items.is_archived or (plan_items.monthly_amount = 0 and (plan_items.repayment is null or plan_items.repayment ? 'isAssumed'))`, [from, to]);
  await db.query("update transactions set other_account_id = $2 where other_account_id = $1", [from, to]);
  await db.query("update merchants set other_account_id = $2 where other_account_id = $1", [from, to]);
  const [kept] = await db.query("select 1 from plan_items where id = $1", [to]);
  if (!kept) return;
  await db.query("update transactions set plan_item_id = $2 where plan_item_id = $1", [from, to]);
  await db.query("update merchants set plan_item_id = $2 where plan_item_id = $1", [from, to]);
  await db.query(
    `insert into plan_item_history (space_id, plan_item_id, starts_on, monthly_amount, category_id)
     select space_id, $2, starts_on, monthly_amount, category_id from plan_item_history where plan_item_id = $1 on conflict do nothing`, [from, to]);
  await db.query("delete from plan_items where id = $1", [from]);
}

async function payFromPlan(db: Db, spaceId: string, loanId: string, choice: z.infer<typeof planChoice>, today: string) {
  const [plan] = await db.query<{ id: string }>("select id from plans where is_current");
  const amount = await monthlyPayment(db, loanId, today);
  const [open] = await db.query("select 1 from accounts where id = $1 and closed_on is null", [loanId]);
  if (!plan || !open || amount === null) return;
  const ids = await readIds(db, spaceId, false);
  if ("itemId" in choice) {
    const id = ids.toRow(choice.itemId);
    const [line] = await db.query("select 1 from plan_items where id = $1 and plan_id = $2 and direction = 'out' and account_id is null and not is_archived", [id, plan.id]);
    if (!line) throw new PastProblem("That line isn’t in your plan any more. Choose another.");
    await movePayment(db, id, loanId);
  } else {
    const categoryId = choice.categoryId && ids.toRow(choice.categoryId);
    await db.query(
      `insert into plan_items (id, space_id, plan_id, category_id, direction, label, monthly_amount, sort_order, account_id)
       select ac.id, ac.space_id, $2, (select id from categories where id = $3), 'out', ac.name, $4,
              (select coalesce(max(sort_order), -1) + 1 from plan_items where plan_id = $2), ac.id
       from accounts ac where ac.id = $1
       on conflict (id) do update set category_id = excluded.category_id, monthly_amount = excluded.monthly_amount,
         account_id = excluded.account_id, repayment = null, is_archived = false`, [loanId, plan.id, categoryId, amount]);
  }
  await noteInPlan(db, today);
}

/** The plan, for the lines and categories a loan's payment could go in. */
export const getPlan = async (db: Db, spaceId: string): Promise<BudgetPlan | null> => (await loadState(db, spaceId, false))?.currentPlan ?? null;

const writePrice = (db: Db, assetId: string, on: string, price: number, source: string) =>
  db.query(
    `insert into prices (asset_id, on_date, price, source) values ($1, $2, $3, $4)
     on conflict (asset_id, on_date) do update set price = excluded.price, source = excluded.source, is_estimate = false`, [assetId, on, price, source]);

/** Something they own one of. A home that a feed only gives an amount for isn't. */
async function findThing(db: Db, accountId: string) {
  const [row] = await db.query<{
    assetId: string; name: string; kind: PastThing["kind"]; opened_on: string | null; worthNow: number | null;
    bought: { on: string; price: number } | null; sold: { on: string; price: number } | null; first: { on: string; price: number } | null;
  }>(`
    select a.id as "assetId", ac.name, a.kind, ac.opened_on,
           -- Once a source has said something newer, that stands.
           (select case when p.source = 'person' then p.price::float8 end from prices p where p.asset_id = a.id and not p.is_estimate
             and p.source not in ('What it cost', 'Sold for') order by p.on_date desc limit 1) as "worthNow",
           (select jsonb_build_object('on', t.on_date, 'price', t.unit_price) from transactions t where t.account_id = ac.id and t.asset_id = a.id and t.kind = 'opening' limit 1) as bought,
           (select jsonb_build_object('on', t.on_date, 'price', t.unit_price) from transactions t where t.account_id = ac.id and t.asset_id = a.id and t.kind = 'trade' and t.units < 0 limit 1) as sold,
           (select jsonb_build_object('on', p.on_date, 'price', p.price) from prices p where p.asset_id = a.id and not p.is_estimate order by p.on_date limit 1) as first
    from accounts ac
    join assets a on a.owner_id = ac.space_id and a.kind in ('property', 'vehicle', 'other')
      and a.id in (select asset_id from balances where account_id = ac.id union all select asset_id from transactions where account_id = ac.id)
    where ac.id = $1 limit 1`, [accountId]);
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Loans and lines of credit
// ---------------------------------------------------------------------------

const LOAN_KINDS = ["loan", "mortgage", "line_of_credit"];
const isThingKind = (kind: string): kind is PastThing["kind"] => kind === "property" || kind === "vehicle" || kind === "other";

interface LoanPlace {
  accountId?: string;
  name: string;
  startedOn: string;
  kind?: "loan" | "mortgage";
  compounds: number;
  securedBy?: string;
}

/** Returns its account. */
async function saveLoan(db: Db, spaceId: string, past: PastLoan, place: LoanPlace, today: string): Promise<string> {
  const { startedOn, securedBy = null } = place;
  if (isAhead(startedOn, today)) throw new PastProblem("A loan here has to have started already.");
  if (past.events.some(({ on }) => on < startedOn || isAhead(on, today))) throw new PastProblem("Everything that happened to a loan has to be after it started, and not in the future.");
  const known = place.accountId ? await findAccount(db, place.accountId) : null;
  const kind = past.isLine ? "line_of_credit" : (place.kind ?? (known && known.kind !== "line_of_credit" ? known.kind : "loan"));
  const [terms] = known ? await db.query<{ compounds: number }>("select compounds_per_year as compounds from loan_terms where account_id = $1", [known.id]) : [];
  const compounds = place.kind ? place.compounds : (terms?.compounds ?? (kind === "mortgage" ? 2 : place.compounds));
  const paidBefore = known ? await monthlyPayment(db, known.id, today) : null;
  let accountId = known?.id;
  if (!accountId) {
    [{ id: accountId }] = await db.query<{ id: string }>(
      "insert into accounts (space_id, name, kind, opened_on) values ($1, $2, $3, $4) returning id", [spaceId, place.name, kind, startedOn]);
  } else if (!(await isFed(db, accountId))) {
    // Paid off or not is worked out again afterwards.
    await db.query("update accounts set name = $2, kind = $3, opened_on = $4, closed_on = null where id = $1", [accountId, place.name, kind, startedOn]);
  }
  await db.query("delete from loan_terms where account_id = $1", [accountId]);
  await db.query("delete from account_rates where account_id = $1", [accountId]);
  await db.query("delete from balances where account_id = $1 and source = 'person'", [accountId]);
  await db.query(
    `insert into loan_terms (space_id, account_id, principal, started_on, compounds_per_year, secured_by, months, down_payment)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [spaceId, accountId, past.principal, startedOn, compounds, securedBy, past.isLine ? null : past.months, past.down]);

  const { perYear } = past;
  const payment = past.isLine ? 0 : (past.payment ?? regularPayment({
    principal: past.principal, annualRate: past.annualRate, compoundsPerYear: compounds, perYear, months: past.months!,
  }));
  const of = <Kind extends LoanEvent["kind"]>(wanted: Kind) => past.events.filter((event): event is Extract<LoanEvent, { kind: Kind }> => event.kind === wanted);
  const row = { space_id: spaceId, account_id: accountId };
  const ids = { space_id: "uuid", account_id: "uuid" };
  // Said twice for one day, the last one stands.
  const byDay = <Row extends { on: string }>(rows: Row[]) => [...new Map(rows.map((each) => [each.on, each])).values()];
  await insertRows(db, "account_rates", { ...ids, starts_on: "date", annual_rate: "numeric" },
    byDay([{ on: startedOn, amount: past.annualRate }, ...of("rate")]).map(({ on, amount }) => ({ ...row, starts_on: on, annual_rate: amount })));
  await insertRows(db, "loan_payments", { ...ids, starts_on: "date", payment: "numeric", payments_per_year: "int" },
    byDay([{ on: startedOn, amount: payment, perYear }, ...of("payment")]).map((each) => ({
      ...row, starts_on: each.on, payment: each.amount, payments_per_year: each.perYear ?? perYear,
    })));
  await insertRows(db, "loan_extras", { ...ids, on_date: "date", amount: "numeric" }, past.events.flatMap((event): object[] =>
    event.kind === "extra" ? [{ ...row, on_date: event.on, amount: event.amount }]
      : event.kind === "borrowed" ? [{ ...row, on_date: event.on, amount: -event.amount }]
      : event.kind === "payoff" ? [{ ...row, on_date: event.on, amount: null }] : []));
  const base = await currencyOf(db, spaceId);
  await insertRows(db, "balances", { ...ids, asset_id: "uuid", on_date: "date", units: "numeric", source: "text" },
    byDay(of("owed")).map(({ on, amount }) => ({ ...row, asset_id: base.id, on_date: on, units: -amount, source: "person" })),
    // A source's own figure for that day stays.
    "on conflict (account_id, asset_id, on_date) do update set units = excluded.units, source = excluded.source, is_estimate = false where balances.is_estimate");
  await followPayment(db, accountId, paidBefore, today);
  return accountId;
}

async function removeLoan(db: Db, accountId: string) {
  if (!(await isFed(db, accountId))) return db.query("delete from accounts where id = $1", [accountId]);
  await db.query("delete from loan_terms where account_id = $1", [accountId]);
  return db.query("delete from balances where account_id = $1 and is_estimate", [accountId]);
}

async function readLoan(db: Db, accountId: string): Promise<{ startedOn: string; loan: PastLoan } | null> {
  const [row] = await db.query<{
    kind: string; principal: number; startedOn: string; months: number | null; down: number | null; compounds: number;
    rates: { on: string; amount: number }[]; payments: { on: string; amount: number; perYear: PastLoan["perYear"] }[];
    extras: { on: string; amount: number | null }[]; owed: { on: string; amount: number }[];
  }>(`
    select ac.kind, l.principal::float8, l.started_on as "startedOn", l.months, l.down_payment::float8 as down, l.compounds_per_year as compounds,
           coalesce((select jsonb_agg(jsonb_build_object('on', starts_on, 'amount', annual_rate) order by starts_on) from account_rates where account_id = ac.id), '[]') as rates,
           coalesce((select jsonb_agg(jsonb_build_object('on', starts_on, 'amount', payment, 'perYear', payments_per_year) order by starts_on) from loan_payments where account_id = ac.id), '[]') as payments,
           coalesce((select jsonb_agg(jsonb_build_object('on', on_date, 'amount', amount) order by on_date, created_at) from loan_extras where account_id = ac.id), '[]') as extras,
           coalesce((select jsonb_agg(jsonb_build_object('on', on_date, 'amount', -units) order by on_date) from balances
             where account_id = ac.id and source = 'person' and not is_estimate), '[]') as owed
    from accounts ac join loan_terms l on l.account_id = ac.id where ac.id = $1`, [accountId]);
  if (!row) return null;
  const { startedOn, principal, months, down, rates, payments, extras, owed } = row;
  const isLine = row.kind === "line_of_credit";
  const annualRate = rates[0]?.amount ?? 0;
  const [first = { on: startedOn, amount: 0, perYear: 12 as const }, ...later] = payments;
  const usual = months ? regularPayment({ principal, annualRate, compoundsPerYear: row.compounds, perYear: first.perYear, months }) : null;
  return {
    startedOn,
    loan: {
      isLine, principal, down, annualRate, months, perYear: first.perYear,
      payment: isLine || (usual !== null && Math.abs(usual - first.amount) < 0.005) ? null : first.amount,
      events: [
        ...rates.slice(1).map((each) => ({ kind: "rate" as const, ...each })),
        ...later.map((each) => ({ kind: "payment" as const, ...each })),
        ...extras.map(({ on, amount }): LoanEvent =>
          amount === null ? { kind: "payoff", on } : amount < 0 ? { kind: "borrowed", on, amount: -amount } : { kind: "extra", on, amount }),
        ...owed.map(({ on, amount }) => ({ kind: "owed" as const, on, amount: Math.max(0, amount) })),
      ].filter(({ on }) => on >= startedOn).sort((a, b) => a.on.localeCompare(b.on)),
    },
  };
}

// ---------------------------------------------------------------------------
// Stocks and coins
// ---------------------------------------------------------------------------

/** The shared thing they traded: what they hold already, or by its ticker. */
async function findShares(database: Database, userId: string, past: PastShares): Promise<string> {
  const { assetId, kind, symbol, currency } = past;
  const [held] = await database.asUser(userId, (db) => db.query<{ id: string }>(
    `select a.id from assets a
     where a.owner_id is null and (a.id = $1 or ($1::uuid is null and a.kind = 'crypto' and $2 = 'crypto' and a.symbol = $3))
       and a.id in (select asset_id from balances union all select asset_id from transactions) limit 1`, [assetId ?? null, kind, symbol]));
  if (held) return held.id;
  if (assetId) throw new PastProblem("That isn’t here any more. Reload to see what is.");
  const [coinId, coinName] = kind === "crypto" && Object.hasOwn(COINS, symbol) ? COINS[symbol] : [];
  const asset: AssetRef = {
    kind, symbol, name: past.name || coinName, coinId,
    // Tickers repeat between countries. Coins are priced in US dollars everywhere here.
    ...(kind === "stock" ? { market: currency === "USD" ? "US" : "CA", quote: currency } : { quote: "USD" }),
  };
  return [...(await findAssets(database, [asset])).values()][0];
}

async function saveShares(db: Db, spaceId: string, past: PastShares, assetId: string, today: string) {
  const [{ symbol, quote }] = await db.query<{ symbol: string; quote: string }>("select symbol, quote from assets where id = $1", [assetId]);
  // Of one day, buying comes first.
  const inOrder = (a: { on: string; units: number }, b: typeof a) => a.on.localeCompare(b.on) || b.units - a.units;
  const trades = past.trades.filter(({ units }) => units !== 0).sort(inOrder);
  if (trades.length === 0 || trades.some(({ on }) => isAhead(on, today))) throw new PastProblem("Add at least one time you bought, none in the future.");

  let accountId = past.accountId;
  let isFedAccount = false;
  let earlier: { on: string; units: number }[] = [];
  if (accountId) {
    await findAccount(db, accountId);
    isFedAccount = await isFed(db, accountId);
    if (!isFedAccount) await db.query("update accounts set closed_on = null where id = $1", [accountId]);
    await db.query("delete from transactions where account_id = $1 and asset_id = $2 and kind = 'trade'", [accountId, assetId]);
  } else {
    const kind = past.kind === "crypto" ? "wallet" : /\b(rrsp|rrif|lira|401k)\b/i.test(past.account) ? "retirement" : "brokerage";
    const called = past.account || (past.kind === "crypto" ? "Coins" : "Shares");
    // Another of theirs with that name is the same one. One that a source feeds already counts what's in it.
    const [same] = await db.query<{ id: string }>(
      `select id from accounts a where lower(name) = lower($1) and kind in ('wallet', 'brokerage', 'retirement')
         and not exists (select 1 from source_records r where r.account_id = a.id)
         and not exists (select 1 from balances b where b.account_id = a.id) limit 1`, [called]);
    if (same) {
      accountId = same.id;
      earlier = await db.query(`select on_date as "on", units::float8 from transactions where account_id = $1 and asset_id = $2`, [accountId, assetId]);
      await db.query("update accounts set closed_on = null where id = $1", [accountId]);
    } else {
      [{ id: accountId }] = await db.query<{ id: string }>("insert into accounts (space_id, name, kind) values ($1, $2, $3) returning id", [spaceId, called, kind]);
    }
  }
  let held = 0;
  for (const { on, units } of [...earlier, ...trades].sort(inOrder)) {
    held += units;
    // A source may know of more than was typed here.
    if (held < -1e-9 && !isFedAccount) throw new PastProblem(`That sells more ${symbol} than you had on ${sayDay(on)}.`);
  }

  // Typed in Canadian dollars, kept in what it's priced in.
  const rates = past.currency === quote ? [] : await db.query<{ on: string; usd: number }>(
    `select p.on_date as "on", p.price::float8 as usd from prices p join assets a on a.id = p.asset_id
     where a.kind = 'currency' and a.symbol = 'CAD' and p.price > 0 order by p.on_date`);
  const toQuote = (price: number | null, on: string) => {
    if (price === null || past.currency === quote) return price;
    const rate = (rates.findLast((each) => each.on <= on) ?? rates[0])?.usd;
    if (!rate) throw new PastProblem("There’s no exchange rate yet to turn that into US dollars. Try prices in US dollars.");
    return past.currency === "CAD" ? price * rate : price / rate;
  };
  const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
  await insertRows(db, "transactions", {
    space_id: "uuid", account_id: "uuid", asset_id: "uuid", on_date: "date", units: "numeric", kind: "text", label: "text", unit_price: "numeric",
  }, trades.map(({ on, units, price }) => ({
    space_id: spaceId, account_id: accountId, asset_id: assetId, on_date: on, units, kind: "trade",
    label: `${units > 0 ? "Bought" : "Sold"} ${count.format(Math.abs(units))} ${symbol}`, unit_price: toQuote(price, on),
  })));
  await writeTradePrices(db, assetId);
  if (past.priceNow !== null) {
    await db.query(
      `insert into own_prices (space_id, asset_id, on_date, price, source) values ($1, $2, $3, $4, 'person')
       on conflict (space_id, asset_id, on_date) do update set price = excluded.price, source = excluded.source, is_estimate = false`,
      [spaceId, assetId, today, toQuote(past.priceNow, today)]);
  }
  // Nothing left in it: it was part of the past, and isn't an empty asset today.
  await db.query(
    `update accounts a set closed_on = (select max(on_date) from transactions where account_id = a.id)
     where a.id = $1 and not exists (select 1 from source_records r where r.account_id = a.id) and not exists (select 1 from balances b where b.account_id = a.id)
       and not exists (select 1 from transactions t where t.account_id = a.id group by t.asset_id having abs(sum(t.units)) > 1e-9)`, [accountId]);
}

/** What was paid is a price for that day, for when no market here goes back that far. */
async function writeTradePrices(db: Db, assetId: string) {
  await db.query("delete from own_prices where asset_id = $1 and (source = 'trade' or is_estimate)", [assetId]);
  await db.query(
    `insert into own_prices (space_id, asset_id, on_date, price, source)
     select space_id, asset_id, on_date, sum(abs(units) * unit_price) / sum(abs(units)), 'trade'
     from transactions where asset_id = $1 and kind = 'trade' and unit_price > 0 and units <> 0 group by 1, 2, 3
     on conflict do nothing`, [assetId]);
}

// ---------------------------------------------------------------------------
// Reading one back
// ---------------------------------------------------------------------------

/** Something a past can be told about, or that one is there for already. */
export interface PastListing extends PastRef {
  /** What the person calls it: the thing, the loan, or the account that shares are in. */
  name: string;
  accountKind: string;
  assetKind: string;
  symbol: string | null;
  asset: string;
  quote: string;
  openedOn: string | null;
  closedOn: string | null;
  /** In the base currency, below zero for what's owed. Null without a price. */
  value: number | null;
  units: number;
  /** A bank or Lunch Money keeps it up to date. */
  isFed: boolean;
  /** Somebody said what happened to it. */
  hasPast: boolean;
  /** Left to pay on the loan it was bought with. Null without one. */
  owedOnIt: number | null;
  /** What the app calls the account, and the loan it was bought with. */
  appId: string;
  loanAppId: string | null;
}

/** All of them, sold and paid off ones too. Purchases and cash aren't looked at. */
export async function listPast(db: Db, today: string): Promise<PastListing[]> {
  // Only to name them the way the app does, so whose they are doesn't matter.
  const ids = await readIds(db, "", false);
  const rows = await db.query<Omit<PastListing, "appId" | "loanAppId"> & { loanId: string | null }>(`
    with held as (select * from holdings_on($1)), pairs as (
      select b.account_id, b.asset_id from balances b join accounts ac on ac.id = b.account_id
      where ac.kind not in ('chequing', 'savings', 'credit_card', 'untracked') group by 1, 2
      union
      select t.account_id, t.asset_id from transactions t join accounts ac on ac.id = t.account_id
      where ac.kind not in ('chequing', 'savings', 'credit_card', 'untracked') group by 1, 2
      union
      select l.account_id, a.id from loan_terms l join spaces s on s.id = l.space_id join assets a on a.kind = 'currency' and a.symbol = s.base_currency
    )
    select ac.id as "accountId", a.id as "assetId", ac.name, ac.kind as "accountKind", a.kind as "assetKind", a.symbol, a.name as asset, a.quote,
           coalesce(ac.opened_on, l.started_on) as "openedOn", ac.closed_on as "closedOn",
           case when h.account_id is null then 0 else h.value end::float8 as value, coalesce(h.units, 0)::float8 as units,
           exists (select 1 from source_records r where r.account_id = ac.id) as "isFed",
           l.account_id is not null or exists (select 1 from transactions t where t.account_id = ac.id and t.asset_id = a.id
             and t.kind in ('opening', 'trade') and t.unit_price is not null) as "hasPast",
           (select coalesce(-sum(owed.value), 0)::float8 from loan_terms on_it left join held owed on owed.account_id = on_it.account_id
             where on_it.secured_by = a.id having count(*) > 0) as "owedOnIt",
           (select on_it.account_id from loan_terms on_it where on_it.secured_by = a.id limit 1) as "loanId"
    from pairs p
    join accounts ac on ac.id = p.account_id join assets a on a.id = p.asset_id
    left join loan_terms l on l.account_id = ac.id
    left join held h on h.account_id = ac.id and h.asset_id = a.id
    -- A car's loan is part of the car.
    where l.secured_by is null
      -- An import turned it into an amount, which is listed too.
      and not (a.owner_id is not null and ac.closed_on is null and h.account_id is null)
      and (a.kind <> 'currency' or ac.kind in ('loan', 'mortgage', 'line_of_credit', 'property', 'vehicle', 'other', 'brokerage', 'retirement'))
    order by ac.closed_on desc nulls first, ac.name, a.name`, [today]);
  return rows.map(({ loanId, ...row }) => ({ ...row, appId: ids.toApp(row.accountId), loanAppId: loanId && ids.toApp(loanId) }));
}

/** What was typed about something held, or for a loan or shares from elsewhere, what's known to start from. Null when there's nothing to say. */
export async function readPast(db: Db, input: unknown): Promise<Past | null> {
  const { accountId, assetId } = z.object({ accountId: z.uuid(), assetId: z.uuid() }).parse(input);
  const [row] = await db.query<{ name: string; kind: string; assetKind: string; symbol: string; asset: string; quote: string; isShared: boolean }>(
    `select ac.name, ac.kind, a.kind as "assetKind", a.symbol, a.name as asset, a.quote, a.owner_id is null as "isShared"
     from accounts ac, assets a where ac.id = $1 and a.id = $2`, [accountId, assetId]);
  if (!row) return null;
  if (LOAN_KINDS.includes(row.kind)) {
    const [secured] = await db.query<{ accountId: string }>(
      `select t.account_id as "accountId" from loan_terms l join transactions t on t.asset_id = l.secured_by and t.kind = 'opening' where l.account_id = $1`, [accountId]);
    // A car's loan is part of the car.
    if (secured) return readThing(db, secured.accountId);
    const known = await readLoan(db, accountId);
    if (known) return { type: "loan", accountId, name: row.name, startedOn: known.startedOn, loan: known.loan };
    const [now] = await db.query<{ rate: number | null; payment: number | null; owed: { on: string; amount: number }[] }>(`
      select (select annual_rate::float8 from account_rates where account_id = $1 order by starts_on desc limit 1) as rate,
             (select monthly_amount::float8 from plan_items where account_id = $1 and repayment is null and monthly_amount > 0 limit 1) as payment,
             -- What somebody typed as owed is a fact like a statement's.
             coalesce((select jsonb_agg(jsonb_build_object('on', on_date, 'amount', greatest(0, -units)) order by on_date) from balances
               where account_id = $1 and source = 'person' and not is_estimate), '[]') as owed`, [accountId]);
    return {
      type: "loan", accountId, name: row.name, startedOn: "",
      loan: { isLine: row.kind === "line_of_credit", principal: 0, down: null, annualRate: now.rate ?? 0, months: null, payment: now.payment, perYear: 12,
        events: now.owed.map((each) => ({ kind: "owed", ...each })) },
    };
  }
  if (isThingKind(row.assetKind)) return readThing(db, accountId);
  // Only an amount so far. Saying when it was bought makes it a thing.
  if (row.assetKind === "currency" && isThingKind(row.kind)) {
    return { type: "thing", accountId, kind: row.kind, name: row.name, boughtOn: "", price: 0, worthNow: null, sold: null, loan: null };
  }
  if (!["stock", "fund", "crypto"].includes(row.assetKind) || !row.isShared) return null;
  const trades = await db.query<PastShares["trades"][number]>(
    `select on_date as "on", units::float8, unit_price::float8 as price from transactions
     where account_id = $1 and asset_id = $2 and kind = 'trade' order by on_date, units desc`, [accountId, assetId]);
  return {
    type: "shares", accountId, assetId, kind: row.assetKind === "crypto" ? "crypto" : "stock", symbol: row.symbol, name: row.asset, account: row.name,
    currency: row.quote === "CAD" ? "CAD" : "USD", priceNow: null, trades,
  };
}

async function readThing(db: Db, accountId: string): Promise<PastThing | null> {
  const known = await findThing(db, accountId);
  if (!known) return null;
  const { assetId, name, kind, bought, sold, first, worthNow } = known;
  const [secured] = await db.query<{ account_id: string }>("select account_id from loan_terms where secured_by = $1 limit 1", [assetId]);
  const loan = secured ? await readLoan(db, secured.account_id) : null;
  return {
    type: "thing", accountId, kind, name, worthNow: sold ? null : worthNow, sold, loan: loan?.loan ?? null,
    boughtOn: bought?.on ?? known.opened_on ?? first?.on ?? "", price: bought?.price ?? first?.price ?? 0,
  };
}
