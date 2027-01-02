import type { Db } from "@/backend/db";
import { insertRows } from "@/backend/db";
import { addMonthsTo, loanBalancesSince, toTime, type Known, type LoanTerms } from "@/lib/loan-history";

/**
 * Prices and balances that are worked out instead of looked up: what a loan stood
 * at two years ago, what a car was worth in between. Each becomes an ordinary row
 * marked as an estimate, so reading never needs to know the maths, and all of them
 * can be thrown away and worked out again. A recorded figure always wins.
 */

const DAY = 86_400_000;

/**
 * Monthly values for something that drifts in price, like a home or a car: a
 * smooth curve through what is known, then its usual yearly change after that.
 */
export function pricesBetween(known: Known[], annualRate: number | null, until: string): Known[] {
  const facts = [...known].sort((a, b) => a.on.localeCompare(b.on));
  const result: Known[] = [];
  facts.forEach((from, index) => {
    const to = facts[index + 1];
    if (!to && annualRate === null) return;
    const end = to?.on ?? until;
    const span = to ? toTime(to.on) - toTime(from.on) : 0;
    for (let month = 1; ; month += 1) {
      const on = addMonthsTo(from.on, month);
      if (on > end || (to && on === end)) break;
      const passed = toTime(on) - toTime(from.on);
      const value = !to
        ? from.value * (1 + (annualRate ?? 0) / 100) ** (passed / DAY / 365.25)
        : from.value > 0 && to.value > 0
          ? from.value * (to.value / from.value) ** (passed / span)
          : from.value + (to.value - from.value) * (passed / span);
      result.push({ on, value: Math.round(value * 100) / 100 });
    }
  });
  return result;
}

/**
 * What a source says a home or car is worth is an amount of money to it. Where somebody said
 * when it was bought it's a thing with a price here, so the amount becomes that day's price.
 * Left as money next to the thing, it would count twice.
 */
const takeInFedPrices = (db: Db) => db.query(`
  with things as (
    select distinct ac.id as account_id, a.id as asset_id, a.quote, ac.opened_on, ac.closed_on
    from accounts ac join transactions t on t.account_id = ac.id and t.kind = 'opening' join assets a on a.id = t.asset_id and a.owner_id = ac.space_id
    where ac.kind in ('property', 'vehicle', 'other')
  ), moved as (
    delete from balances b using things t, assets c
    where b.account_id = t.account_id and c.id = b.asset_id and c.kind = 'currency' and c.symbol = t.quote
    returning t.asset_id, t.opened_on, t.closed_on, b.on_date, b.units, b.source
  )
  insert into prices (asset_id, on_date, price, source)
  select asset_id, on_date, greatest(0, units), source from moved where on_date > opened_on and (closed_on is null or on_date < closed_on)
  on conflict (asset_id, on_date) do update set price = excluded.price, source = excluded.source, is_estimate = false
  where prices.is_estimate or prices.source = excluded.source`);

/** Works every estimate out again from what is known now. Runs as the person. */
export async function refreshEstimates(db: Db, today: string): Promise<{ balances: number; prices: number }> {
  await db.query("delete from balances where is_estimate");
  await takeInFedPrices(db);
  await db.query(
    "delete from prices where is_estimate and asset_id in (select id from assets where owner_id = app_space())",
  );

  const loans = await db.query<{
    space_id: string; account_id: string; asset_id: string; principal: number; started_on: string; months: number | null;
    compounds_per_year: number; extras: NonNullable<LoanTerms["extras"]>; first_line: string | null; payments: LoanTerms["payments"] | null;
    rates: { startsOn: string; annualRate: number }[]; recorded: Known[];
  }>(`
    select l.space_id, l.account_id, c.id as asset_id, l.principal::float8, l.started_on, l.months, l.compounds_per_year,
           -- Where its own statement lines begin, those tell the story.
           (select min(t.on_date) from transactions t where t.account_id = l.account_id) as first_line,
           coalesce((select jsonb_agg(jsonb_build_object('on', e.on_date, 'amount', e.amount::float8) order by e.on_date, e.created_at)
             from loan_extras e where e.account_id = l.account_id), '[]') as extras,
           (select jsonb_agg(jsonb_build_object('startsOn', p.starts_on, 'amount', p.payment::float8, 'perYear', p.payments_per_year) order by p.starts_on)
             from loan_payments p where p.account_id = l.account_id) as payments,
           coalesce((select jsonb_agg(jsonb_build_object('startsOn', r.starts_on, 'annualRate', r.annual_rate::float8) order by r.starts_on)
             from account_rates r where r.account_id = l.account_id), '[]') as rates,
           coalesce((select jsonb_agg(jsonb_build_object('on', b.on_date, 'value', -b.units::float8))
             from balances b where b.account_id = l.account_id and b.asset_id = c.id), '[]') as recorded
    from loan_terms l
    join spaces me on me.id = l.space_id
    join assets c on c.kind = 'currency' and c.symbol = coalesce(
      (select a.symbol from balances b join assets a on a.id = b.asset_id
        where b.account_id = l.account_id and a.kind = 'currency' limit 1), me.base_currency)`);
  const balances = loans.flatMap((loan) =>
    loanBalancesSince(
      {
        principal: loan.principal,
        startedOn: loan.started_on,
        payments: loan.payments ?? [],
        compoundsPerYear: loan.compounds_per_year,
        rates: loan.rates,
        months: loan.months,
        extras: loan.extras,
      },
      loan.recorded,
      today,
    ).filter(({ on }) => !loan.first_line || on < loan.first_line).map(({ on, value }) => ({
      space_id: loan.space_id, account_id: loan.account_id, asset_id: loan.asset_id,
      on_date: on, units: -value, source: "loan maths", is_estimate: true,
    })),
  );
  await insertRows(db, "balances", {
    space_id: "uuid", account_id: "uuid", asset_id: "uuid", on_date: "date",
    units: "numeric", source: "text", is_estimate: "boolean",
  }, balances, "on conflict do nothing");

  const things = await db.query<{ asset_id: string; annual_rate: number | null; known: Known[] }>(`
    select a.id as asset_id, max(r.annual_rate)::float8 as annual_rate,
           jsonb_agg(jsonb_build_object('on', p.on_date, 'value', p.price::float8)) as known
    from assets a join prices p on p.asset_id = a.id left join price_rules r on r.asset_id = a.id
    where a.owner_id = app_space()
    group by a.id`);
  const prices = things.flatMap(({ asset_id, annual_rate, known }) =>
    pricesBetween(known, annual_rate, today).map(({ on, value }) => ({
      asset_id, on_date: on, price: value, source: "curve", is_estimate: true,
    })),
  );
  await insertRows(db, "prices", {
    asset_id: "uuid", on_date: "date", price: "numeric", source: "text", is_estimate: "boolean",
  }, prices, "on conflict do nothing");

  // What the person paid for shares, and what they said those are worth, joined to whatever
  // the market is known to have said. A split in between would make nonsense of a curve.
  await db.query("delete from own_prices where is_estimate");
  const shares = await db.query<{ space_id: string; asset_id: string; known: Known[] }>(`
    select space_id, asset_id, jsonb_agg(jsonb_build_object('on', on_date, 'value', price)) as known
    from (
      select o.space_id, o.asset_id, o.on_date, o.price::float8 as price from own_prices o
      where not exists (select 1 from prices p where p.asset_id = o.asset_id and p.on_date = o.on_date)
      union all
      select o.space_id, p.asset_id, p.on_date, p.price::float8
      from (select distinct space_id, asset_id from own_prices) o join prices p on p.asset_id = o.asset_id
    ) both_kinds
    where not exists (select 1 from asset_splits s where s.asset_id = both_kinds.asset_id)
    group by space_id, asset_id`);
  await insertRows(db, "own_prices", {
    space_id: "uuid", asset_id: "uuid", on_date: "date", price: "numeric", source: "text", is_estimate: "boolean",
  }, shares.flatMap(({ space_id, asset_id, known }) =>
    pricesBetween(known, null, today).map(({ on, value }) => ({ space_id, asset_id, on_date: on, price: value, source: "curve", is_estimate: true }))),
  "on conflict do nothing");
  return { balances: balances.length, prices: prices.length };
}
