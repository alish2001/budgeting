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

/**
 * One holding through time. Everything that stays the same is said once, and what rarely
 * moves only when it does, so ten years of someone's money is one small answer.
 */
export interface HoldingSeries extends Omit<HoldingRow, "units" | "price" | "value" | "isEstimate"> {
  /** The first step it was there. */
  from: number;
  /** What it was worth at each step from there. Null when it wasn't held. */
  values: (number | null)[];
  /** [step, amount], each holding until the next. Left out for money. */
  units: [step: number, units: number][];
  prices: [step: number, price: number | null][];
  /** From which steps it's worked out (1) or recorded (0). */
  estimates: [step: number, isEstimate: 0 | 1][];
}

export interface WorthSeries {
  /** Every step, oldest first. */
  days: string[];
  holdings: HoldingSeries[];
}

/** Everything held at each of about `points` steps, from the first day anything is known. */
export async function getWorthSeries(db: Db, until: string, points: number): Promise<WorthSeries> {
  const [{ since }] = await db.query<{ since: string | null }>(
    `select least(
       (select min(t.on_date) from transactions t join accounts ac on ac.id = t.account_id where ac.kind <> 'untracked'),
       (select min(b.on_date) from balances b join accounts ac on ac.id = b.account_id where ac.kind <> 'untracked'),
       (select min(opened_on) from accounts where kind <> 'untracked')) as since`);
  if (!since || since > until) return { days: [], holdings: [] };
  const span = (Date.parse(until) - Date.parse(since)) / 86_400_000;
  const stepDays = Math.max(1, Math.ceil(span / points));
  const last = Math.floor(span / stepDays);
  const rows = await db.query<Omit<HoldingSeries, "from" | "values" | "units" | "prices" | "estimates"> & {
    steps: [step: number, units: number, price: number | null, value: number | null, isEstimate: 0 | 1][];
  }>(
    `select ac.id as "accountId", ac.name as account, ac.institution, ac.kind as "accountKind",
            a.id as "assetId", a.symbol, a.name as asset, a.kind as "assetKind", ${GROUP} as "group", a.quote,
            (select r.provider from price_rules r where r.asset_id = a.id and r.provider_symbol is not null) as market,
            h.steps
     from (
       select account_id, asset_id,
              jsonb_agg(jsonb_build_array($3::int - ($2::date - on_date) / $4::int, units, price, value, is_estimate::int) order by on_date) as steps
       from holding_history($1, $2, $4) group by 1, 2
     ) h join accounts ac on ac.id = h.account_id join assets a on a.id = h.asset_id`,
    [since, until, last, stepDays]);
  return {
    days: Array.from({ length: last + 1 }, (_, step) => new Date(Date.parse(until) - (last - step) * stepDays * 86_400_000).toISOString().slice(0, 10)),
    holdings: rows.map(({ steps, ...about }) => {
      const from = steps[0][0];
      const values = Array<number | null>(steps.at(-1)![0] - from + 1).fill(null);
      for (const [step, , , value] of steps) values[step - from] = value ?? 0;
      const changes = <Value>(pick: (step: (typeof steps)[number]) => Value) =>
        steps.map((step): [number, Value] => [step[0], pick(step)]).filter(([, value], index, all) => index === 0 || value !== all[index - 1][1]);
      const isCounted = about.assetKind !== "currency";
      return {
        ...about, from, values,
        units: isCounted ? changes(([, units]) => units) : [],
        prices: isCounted ? changes(([, , price]) => price) : [],
        estimates: changes(([, , , , isEstimate]) => isEstimate),
      };
    }),
  };
}

/** The days worth marking on a chart: something big bought, sold, opened or paid off. */
export function getMoments(db: Db): Promise<Moment[]> {
  return db.query<Moment>(
    `select on_date as "on", label from transactions where kind = 'opening' and label <> ''
     union all
     select on_date, label from transactions where kind = 'trade' and units < 0
     union all
     select ac.closed_on, ac.name || case when l.account_id is null then ' closed' else ' paid off' end
     from accounts ac left join loan_terms l on l.account_id = ac.id
       and exists (select 1 from balances b where b.account_id = ac.id and b.on_date = ac.closed_on and b.units = 0)
     where ac.closed_on is not null
       -- Selling the last of it says so already.
       and not exists (select 1 from transactions t where t.account_id = ac.id and t.kind = 'trade' and t.on_date = ac.closed_on)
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
     left join lateral (select least((select min(on_date) from prices where asset_id = a.id), (select min(on_date) from own_prices where asset_id = a.id)) as first) p on true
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
