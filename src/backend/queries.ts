import type { Db } from "@/backend/db";

/** Questions the app asks. Each is one trip to the database. */

export type Group = "cash" | "investments" | "crypto" | "home" | "vehicles" | "other" | "debts";

/** What something counts as when net worth is split up. */
const GROUP = `case
  when ac.kind in ('credit_card', 'line_of_credit', 'loan', 'mortgage') then 'debts'
  when a.kind = 'crypto' then 'crypto'
  when a.kind = 'property' or ac.kind = 'property' then 'home'
  when a.kind = 'vehicle' or ac.kind = 'vehicle' then 'vehicles'
  when a.kind in ('stock', 'fund') or ac.kind in ('brokerage', 'retirement') then 'investments'
  when a.kind = 'currency' and ac.kind in ('chequing', 'savings') then 'cash'
  when ac.kind = 'wallet' then 'crypto'
  else 'other' end`;

export interface WorthPoint {
  on: string;
  total: number;
  groups: Partial<Record<Group, number>>;
}

/** Net worth at every step, oldest first. */
export async function getWorthHistory(db: Db, since: string, until: string, stepDays: number): Promise<WorthPoint[]> {
  return db.query<WorthPoint>(
    `select on_date as "on", sum(value)::float8 as total, jsonb_object_agg(part, value) as groups
     from (
       select h.on_date, ${GROUP} as part, sum(h.value)::float8 as value
       from holding_history($1, $2, $3) h
       join accounts ac on ac.id = h.account_id join assets a on a.id = h.asset_id
       group by 1, 2
     ) parts group by on_date order by on_date`,
    [since, until, stepDays]);
}

export interface HoldingRow {
  accountId: string;
  account: string;
  institution: string | null;
  accountKind: string;
  assetId: string;
  symbol: string | null;
  asset: string;
  assetKind: string;
  group: Group;
  units: number;
  price: number | null;
  quote: string;
  value: number;
  isEstimate: boolean;
  /** Whose prices it follows, such as "coinmarketcap". */
  market: string | null;
}

/** Everything held on a day: turn it by asset or by account as needed. */
export function getHoldings(db: Db, on: string): Promise<HoldingRow[]> {
  return db.query<HoldingRow>(
    `select ac.id as "accountId", ac.name as account, ac.institution, ac.kind as "accountKind",
            a.id as "assetId", a.symbol, a.name as asset, a.kind as "assetKind", ${GROUP} as "group",
            h.units::float8 as units, h.price::float8 as price, a.quote,
            coalesce(h.value, 0)::float8 as value, h.is_estimate as "isEstimate",
            (select r.provider from price_rules r where r.asset_id = a.id and r.provider_symbol is not null) as market
     from holdings_on($1) h join accounts ac on ac.id = h.account_id join assets a on a.id = h.asset_id
     order by h.value desc nulls last, ac.name, a.name`,
    [on]);
}

export interface Moment {
  on: string;
  label: string;
}

/** The days worth marking on a chart: something big bought, sold, opened or paid off. */
export function getMoments(db: Db): Promise<Moment[]> {
  return db.query<Moment>(
    `select on_date as "on", label from transactions where kind = 'opening' and label <> ''
     union all
     select on_date, label from transactions where kind = 'trade' and units < 0
     union all
     select closed_on, name || ' closed' from accounts where closed_on is not null
     order by 1`);
}

export interface PriceGap {
  asset: string;
  /** The first day it counts from. Null when there is no price at all. */
  pricedFrom: string | null;
}

/** What was held before any price for it is known, so net worth leaves it out until then. */
export function getPriceGaps(db: Db): Promise<PriceGap[]> {
  return db.query<PriceGap>(
    `select a.name as asset, p.first as "pricedFrom"
     from (
       select asset_id, min(least(on_date, ac.opened_on)) as first
       from (select account_id, asset_id, on_date from balances where units <> 0
             union all select account_id, asset_id, on_date from transactions where units <> 0) held
       join accounts ac on ac.id = held.account_id
       where ac.kind <> 'untracked' group by asset_id
     ) h
     join assets a on a.id = h.asset_id and a.kind <> 'currency'
     left join lateral (select min(on_date) as first from prices where asset_id = a.id) p on true
     -- A few days without one isn't worth mentioning.
     where p.first is null or p.first > h.first + 7
     order by a.name`);
}

export interface AccountFacts {
  accountId: string;
  rate: number | null;
  rateSince: string | null;
  payment: number | null;
  paymentsPerYear: number | null;
  startedOn: string | null;
  principal: number | null;
  product: { name: string; institution: string; facts: Record<string, unknown> } | null;
}

/** What a bank feed leaves out: interest, loan terms and what a card is. */
export function getAccountFacts(db: Db): Promise<AccountFacts[]> {
  return db.query<AccountFacts>(
    `select ac.id as "accountId", r.annual_rate::float8 as rate, r.starts_on as "rateSince",
            lp.payment::float8 as payment, lp.payments_per_year as "paymentsPerYear", l.started_on as "startedOn",
            l.principal::float8 as principal,
            case when p.id is not null then jsonb_build_object('name', p.name, 'institution', p.institution, 'facts', p.facts) end as product
     from accounts ac
     left join lateral (select annual_rate, starts_on from account_rates where account_id = ac.id and starts_on <= current_date
                        order by starts_on desc limit 1) r on true
     left join loan_terms l on l.account_id = ac.id
     left join lateral (select payment, payments_per_year from loan_payments where account_id = ac.id and starts_on <= current_date
                        order by starts_on desc limit 1) lp on true
     left join products p on p.id = ac.product_id`);
}

export interface TagTotal {
  id: string;
  name: string;
  total: number;
  count: number;
  hasMore: boolean;
  isUnsure: boolean;
}

/**
 * Spending one level further in. `within` is the tag to open; leave it out for the
 * top. A purchase's own tag wins over the one its shop has.
 */
export function getSpendingByTag(
  db: Db,
  { since, until, within = null }: { since: string; until: string; within?: string | null },
): Promise<TagTotal[]> {
  return db.query<TagTotal>(
    `with recursive below as (
       select id, id as top from tags where angle = 'what' and parent_id is not distinct from $3::uuid
       union all
       select t.id, b.top from tags t join below b on t.parent_id = b.id
     ),
     tagged as (
       select t.id, t.units, coalesce(own.tag_id, shop.tag_id) as tag_id, coalesce(own.is_unsure, shop.is_unsure) as is_unsure
       from transactions t
       left join (select tt.* from transaction_tags tt join tags g on g.id = tt.tag_id and g.angle = 'what') own on own.transaction_id = t.id
       left join (select mt.* from merchant_tags mt join tags g on g.id = mt.tag_id and g.angle = 'what') shop on shop.merchant_id = t.merchant_id
       where t.kind = 'spending' and t.on_date between $1 and $2
     )
     select g.id, g.name, -sum(s.units)::float8 as total, count(*)::int as count, bool_or(s.is_unsure) as "isUnsure",
            exists (select 1 from tags c where c.parent_id = g.id) as "hasMore"
     from tagged s join below b on b.id = s.tag_id join tags g on g.id = b.top
     group by g.id order by total desc`,
    [since, until, within]);
}

/** Adds something bought in the past and still held, then works out what it was worth since. */
export interface PastPurchase {
  kind: "property" | "vehicle" | "other";
  name: string;
  boughtOn: string;
  price: number;
  worthNow: number | null;
  loan: { principal: number; annualRate: number; payment: number } | null;
}

export async function addPastPurchase(db: Db, spaceId: string, purchase: PastPurchase, today: string): Promise<void> {
  const { kind, name, boughtOn, price, worthNow, loan } = purchase;
  const [{ base }] = await db.query<{ base: string }>("select base_currency as base from spaces where id = $1", [spaceId]);
  const [account] = await db.query<{ id: string }>(
    "insert into accounts (space_id, name, kind, opened_on) values ($1, $2, $3, $4) returning id", [spaceId, name, kind, boughtOn]);
  const [asset] = await db.query<{ id: string }>(
    "insert into assets (owner_id, kind, name, quote) values ($1, $2, $3, $4) returning id", [spaceId, kind, name, base]);
  await db.query(
    `insert into transactions (space_id, account_id, asset_id, on_date, units, kind, label, unit_price)
     values ($1, $2, $3, $4, 1, 'opening', $5, $6)`,
    [spaceId, account.id, asset.id, boughtOn, `Bought ${name}`, price]);
  await db.query("insert into prices (asset_id, on_date, price, source) values ($1, $2, $3, 'What it cost')", [asset.id, boughtOn, price]);
  if (worthNow !== null && boughtOn < today) {
    await db.query("insert into prices (asset_id, on_date, price, source) values ($1, $2, $3, 'person')", [asset.id, today, worthNow]);
  }
  await db.query("insert into price_rules (asset_id, method, annual_rate) values ($1, 'growth', $2)",
    [asset.id, kind === "property" ? 3.1 : kind === "vehicle" ? -15 : 2.1]);
  if (loan) {
    const [debt] = await db.query<{ id: string }>(
      "insert into accounts (space_id, name, kind, opened_on) values ($1, $2, $3, $4) returning id",
      [spaceId, `${name} loan`, kind === "property" ? "mortgage" : "loan", boughtOn]);
    await db.query("insert into account_rates (space_id, account_id, starts_on, annual_rate) values ($1, $2, $3, $4)",
      [spaceId, debt.id, boughtOn, loan.annualRate]);
    await db.query(
      `insert into loan_terms (space_id, account_id, principal, started_on, compounds_per_year, secured_by)
       values ($1, $2, $3, $4, $5, $6)`,
      [spaceId, debt.id, loan.principal, boughtOn, kind === "property" ? 2 : 12, asset.id]);
    await db.query("insert into loan_payments (space_id, account_id, starts_on, payment) values ($1, $2, $3, $4)",
      [spaceId, debt.id, boughtOn, loan.payment]);
  }
}
