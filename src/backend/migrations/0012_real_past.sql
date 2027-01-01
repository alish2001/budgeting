-- What really happened to a loan, and what somebody really paid for their shares.

-- How long it was meant to take. What was paid regularly stays in `loan_payments`.
alter table loan_terms add column months int check (months between 1 and 600);
-- Paid up front, so the form can show it again. Not part of the loan.
alter table loan_terms add column down_payment numeric check (down_payment >= 0);

-- What came on top of the payments. Below zero is more borrowed, which with no regular
-- payment makes it a line of credit. Null paid off everything that was left. A balance
-- from a statement isn't one of these: it goes in `balances`, like any other.
create table loan_extras (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
  account_id uuid not null references loan_terms (account_id) on delete cascade,
  on_date date not null,
  amount numeric,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (space_id, account_id) references accounts (space_id, id) on delete cascade
);
create index loan_extras_account on loan_extras (account_id, on_date);
select keep_in_space('loan_extras');

-- Prices of shared things that only one space knows of: what they paid, what they say it's
-- worth, and the curve in between. `prices` is everybody's, so none of it belongs there.
create table own_prices (
  space_id uuid not null references spaces (id) on delete cascade,
  asset_id uuid not null references assets (id) on delete cascade,
  on_date date not null,
  price numeric not null check (price >= 0),
  source text not null,
  is_estimate boolean not null default false,
  primary key (space_id, asset_id, on_date)
);
select keep_in_space('own_prices');

-- The same as in 0002, with a space's own prices next to everybody's. On a day that has
-- both, everybody's counts.
create or replace function holding_history(since_day date, until_day date, step_days int default 1)
returns table (
  on_date date, account_id uuid, asset_id uuid,
  units numeric, price numeric, value numeric, is_estimate boolean
)
language sql stable as $$
  with me as (select id, base_currency from spaces where id = (select app_space())),
  last_step as (select (until_day - since_day) / step_days as n),
  -- How many of today's shares one share was, between splits. No row means one.
  factors as (
    select asset_id, on_date as before_day,
           coalesce(lag(on_date) over (partition by asset_id order by on_date), '-infinity') as from_day,
           multiply(ratio) over (partition by asset_id order by on_date desc) as factor
    from asset_splits
  ),
  raw_events as (
    -- A day's transactions come before the balance at the end of it.
    select t.account_id, t.asset_id, t.on_date, 0 as part, sum(t.units) as change,
           null::numeric as counted, false as is_estimate, bool_or(t.kind = 'opening') as is_opening
    from transactions t, me
    where t.space_id = me.id and t.on_date <= current_date
    group by 1, 2, 3
    union all
    select b.account_id, b.asset_id, b.on_date, 1, 0, b.units, b.is_estimate, false
    from balances b, me
    where b.space_id = me.id
  ),
  events as (
    select e.account_id, e.asset_id, e.on_date, e.part, e.change * coalesce(f.factor, 1) as change,
           e.counted * coalesce(f.factor, 1) as counted, e.is_estimate, e.is_opening
    from raw_events e
    left join factors f on f.asset_id = e.asset_id and e.on_date >= f.from_day and e.on_date < f.before_day
  ),
  running as (
    select e.*,
           sum(change) over w as total,
           count(counted) over w as anchor,
           row_number() over w = 1 as is_first,
           bool_or(is_opening) over (partition by e.account_id, e.asset_id) as has_opening
    from events e
    window w as (partition by e.account_id, e.asset_id order by e.on_date, e.part)
  ),
  anchored as (
    select r.*,
           -- How far off the running total is, according to the last balance seen...
           max(counted - total) over (partition by r.account_id, r.asset_id, r.anchor) as correction,
           bool_or(r.is_estimate) over (partition by r.account_id, r.asset_id, r.anchor) as from_estimate
    from running r
  ),
  corrected as materialized (
    select a.account_id, a.asset_id, a.on_date, a.part, a.change, a.is_first, a.has_opening,
           -- ...or, before any balance, according to the first one.
           a.total + coalesce(a.correction, first_value(a.correction) over (
             partition by a.account_id, a.asset_id order by (a.anchor = 0), a.anchor, a.on_date, a.part
           ), 0) as units,
           a.from_estimate as is_estimate
    from anchored a
  ),
  bounded as (
    select c.account_id, c.asset_id, c.on_date, c.part, c.units, c.is_estimate from corrected c
    union all
    -- From the day it opened to the first record, assume it didn't move.
    select c.account_id, c.asset_id, ac.opened_on, 0, c.units - c.change, true
    from corrected c join accounts ac on ac.id = c.account_id
    where c.is_first and not c.has_opening and ac.opened_on < c.on_date
  ),
  -- Which step a change first shows up in, keeping only the last one for each.
  stepped as (
    select distinct on (b.account_id, b.asset_id, step)
           b.account_id, b.asset_id, b.units, b.is_estimate,
           greatest(0, l.n - (until_day - b.on_date) / step_days) as step
    from bounded b join accounts ac on ac.id = b.account_id, last_step l
    where b.on_date <= until_day and ac.kind <> 'untracked'
    order by b.account_id, b.asset_id, step, b.on_date desc, b.part desc
  ),
  spans as (
    select s.*, coalesce(lead(step) over (partition by s.account_id, s.asset_id order by step), l.n + 1) as next_step
    from stepped s, last_step l
  ),
  held as (
    select step_no, s.account_id, s.asset_id, s.units, s.is_estimate
    from spans s cross join lateral generate_series(s.step, s.next_step - 1) as step_no
    where s.units <> 0
  ),
  -- Prices the same way: the last one seen stands until the next. Currencies are
  -- priced in US dollars, so any two of them can be compared.
  held_assets as (
    select a.id, a.kind = 'currency' as is_currency, case when a.kind = 'currency' then a.symbol else a.quote end as currency
    from assets a where a.id in (select asset_id from stepped)
  ),
  currencies as (
    select a.id, a.symbol from assets a
    where a.kind = 'currency' and a.symbol in (select currency from held_assets union all select base_currency from me)
  ),
  price_steps as (
    select distinct on (p.asset_id, step) p.asset_id, p.price, p.on_date, p.is_estimate,
           greatest(0, l.n - (until_day - p.on_date) / step_days) as step
    from (
      select asset_id, price, on_date, is_estimate, false as is_own from prices
      union all
      select o.asset_id, o.price, o.on_date, o.is_estimate, true from own_prices o where o.space_id = (select id from me)
    ) p, last_step l
    where p.on_date <= until_day
      and p.asset_id in (select id from held_assets where not is_currency union all select id from currencies where symbol <> 'USD')
    order by p.asset_id, step, p.on_date desc, p.is_own
  ),
  price_spans as (
    select s.*, coalesce(lead(step) over (partition by s.asset_id order by step), l.n + 1) as next_step
    from price_steps s, last_step l
  ),
  priced as (
    select s.asset_id, step_no, s.price, coalesce(f.factor, 1) as factor, s.is_estimate
    from price_spans s
    left join factors f on f.asset_id = s.asset_id and s.on_date >= f.from_day and s.on_date < f.before_day
    cross join lateral generate_series(s.step, s.next_step - 1) as step_no
  ),
  rates as (
    select c.symbol, p.step_no, p.price as usd from currencies c join priced p on p.asset_id = c.id
    union all
    select 'USD', i, 1 from last_step l, generate_series(0, l.n) i
  )
  select until_day - (l.n - h.step_no) * step_days, h.account_id, h.asset_id,
         case when f.factor is null then h.units else trim_scale(round(h.units / f.factor, 12)) end,
         case when a.is_currency then 1 when f.factor is null and p.factor = 1 then p.price
              else trim_scale(round(p.price * coalesce(f.factor, 1) / p.factor, 12)) end,
         round(h.units * case when a.is_currency then 1 else p.price / p.factor end * r.usd / b.usd, 2),
         h.is_estimate or coalesce(p.is_estimate, false)
  from held h
  cross join last_step l
  cross join me
  join held_assets a on a.id = h.asset_id
  join accounts ac on ac.id = h.account_id
  left join priced p on p.asset_id = h.asset_id and p.step_no = h.step_no and not a.is_currency
  left join factors f on f.asset_id = h.asset_id
    and until_day - (l.n - h.step_no) * step_days >= f.from_day and until_day - (l.n - h.step_no) * step_days < f.before_day
  left join rates r on r.symbol = a.currency and r.step_no = h.step_no
  left join rates b on b.symbol = me.base_currency and b.step_no = h.step_no
  where ac.closed_on is null or until_day - (l.n - h.step_no) * step_days < ac.closed_on
$$;
