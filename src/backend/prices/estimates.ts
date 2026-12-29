import type { Db } from "@/backend/db";
import { insertRows } from "@/backend/db";

/**
 * Prices and balances that are worked out instead of looked up: what a loan stood
 * at two years ago, what a car was worth in between. Each becomes an ordinary row
 * marked as an estimate, so reading never needs to know the maths, and all of them
 * can be thrown away and worked out again. A recorded figure always wins.
 */

export interface Known {
  on: string;
  value: number;
}

const DAY = 86_400_000;
const toTime = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The same day some months later, or the last day of a shorter month. */
export function addMonthsTo(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return toDay(Date.UTC(year, month - 1 + months, Math.min(date, lastDay)));
}

export interface LoanTerms {
  principal: number;
  startedOn: string;
  /** 2 for Canadian mortgages. */
  compoundsPerYear: number;
  /** Oldest first. The first one counts from the start; a renewal adds another. */
  payments: { startsOn: string; amount: number; perYear: number }[];
  /** Yearly, in percent, oldest first. The first one counts from the start. */
  rates: { startsOn: string; annualRate: number }[];
}

/**
 * What a loan stood at after every payment, from the day it began. Where a real
 * balance is known it carries on from that instead of its own answer.
 */
export function loanBalancesSince(terms: LoanTerms, recorded: Known[], until: string): Known[] {
  const { startedOn, payments, compoundsPerYear, rates } = terms;
  const facts = [...recorded].sort((a, b) => a.on.localeCompare(b.on));
  const result: Known[] = [{ on: startedOn, value: terms.principal }];
  let paying = payments[0] ?? { startsOn: startedOn, amount: 0, perYear: 12 };
  // Paydays are counted from here: the start, or the last time how often changed.
  let anchor = startedOn;
  let count = 0;
  let balance = terms.principal;
  let nextFact = 0;
  const growth = (on: string, years: number) => {
    const rate = rates.findLast(({ startsOn }) => startsOn <= on) ?? rates[0];
    return (1 + (rate?.annualRate ?? 0) / 100 / compoundsPerYear) ** (compoundsPerYear * years);
  };
  while (balance > 0) {
    const last = result.at(-1)!.on;
    count += 1;
    let on = payday(anchor, paying.perYear, count);
    const latest = payments.findLast(({ startsOn }) => startsOn <= on);
    if (latest && latest !== paying) {
      if (latest.perYear !== paying.perYear && latest.startsOn > last) {
        // Interest up to the change, then the new schedule starts with a payment that day.
        balance *= growth(latest.startsOn, (toTime(latest.startsOn) - toTime(last)) / DAY / 365.25) / growth(latest.startsOn, 1 / latest.perYear);
        anchor = latest.startsOn;
        count = 0;
        on = anchor;
      }
      paying = latest;
    }
    if (on > until) break;
    balance = Math.max(0, balance * growth(on, 1 / paying.perYear) - paying.amount);
    while (nextFact < facts.length && facts[nextFact].on <= on) {
      balance = facts[nextFact].value;
      nextFact += 1;
    }
    result.push({ on, value: Math.round(balance * 100) / 100 });
  }
  return result;
}

function payday(startedOn: string, perYear: number, count: number): string {
  if (perYear === 26 || perYear === 52) return toDay(toTime(startedOn) + count * (364 / perYear) * DAY);
  if (perYear === 24) {
    const day = addMonthsTo(startedOn, Math.floor(count / 2));
    return count % 2 === 0 ? day : toDay(toTime(day) + 15 * DAY);
  }
  return addMonthsTo(startedOn, count * (12 / perYear));
}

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

/** Works every estimate out again from what is known now. Runs as the person. */
export async function refreshEstimates(db: Db, today: string): Promise<{ balances: number; prices: number }> {
  await db.query("delete from balances where is_estimate");
  await db.query(
    "delete from prices where is_estimate and asset_id in (select id from assets where owner_id = app_space())",
  );

  const loans = await db.query<{
    space_id: string; account_id: string; asset_id: string; principal: number; started_on: string;
    compounds_per_year: number; payments: LoanTerms["payments"] | null;
    rates: { startsOn: string; annualRate: number }[]; recorded: Known[];
  }>(`
    select l.space_id, l.account_id, c.id as asset_id, l.principal::float8, l.started_on, l.compounds_per_year,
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
      },
      loan.recorded,
      today,
    ).map(({ on, value }) => ({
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
  return { balances: balances.length, prices: prices.length };
}
