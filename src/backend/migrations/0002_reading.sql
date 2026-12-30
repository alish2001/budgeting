-- Who is asking, and whose money they are looking at: the space they picked, if they
-- are in it, or else their first. No space means nothing to see.
create function app_user() returns uuid language sql stable as
  $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create function app_space() returns uuid language sql stable as $$
  select m.space_id from members m
  where m.user_id = app_user()
    and m.space_id = coalesce(nullif(current_setting('app.space_id', true), '')::uuid, m.space_id)
  order by m.joined_at, m.space_id limit 1
$$;

-- Reading. In the database rather than the app, so the app, an AI agent and a
-- person at a SQL prompt all get the same answer to "what was I worth?".

-- What each account held at the end of every `step_days`, counting back from
-- `until_day`. A holding's amount is the running total of its transactions, set
-- right by every recorded balance. Before the first balance it is worked backwards
-- from it, which is how one balance from today becomes years of history.
create aggregate multiply(numeric) (sfunc = numeric_mul, stype = numeric);

create function holding_history(since_day date, until_day date, step_days int default 1)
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
    from prices p, last_step l
    where p.on_date <= until_day
      and p.asset_id in (select id from held_assets where not is_currency union all select id from currencies where symbol <> 'USD')
    order by p.asset_id, step, p.on_date desc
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

-- Everything held on one day.
create function holdings_on(on_day date default current_date)
returns table (
  account_id uuid, asset_id uuid, units numeric, price numeric, value numeric, is_estimate boolean
)
language sql stable as $$
  select h.account_id, h.asset_id, h.units, h.price, h.value, h.is_estimate
  from holding_history(on_day, on_day, 1) h
$$;

-- The same, with names: the one to start from when asking questions.
create view holdings as
  select ac.name as account, ac.institution, ac.kind as account_kind, ac.wrapper,
         a.symbol, a.name as asset, a.kind as asset_kind,
         h.units, h.price, a.quote as price_currency, h.value, h.is_estimate,
         h.account_id, h.asset_id
  from holdings_on(current_date) h
  join accounts ac on ac.id = h.account_id
  join assets a on a.id = h.asset_id;
alter view holdings set (security_invoker = true);

-- Money spent, positive, with the budget category's full path.
create view spending with (security_invoker = true) as
  with recursive paths as (
    select id, name as path from categories where parent_id is null
    union all
    select c.id, p.path || ' > ' || c.name from categories c join paths p on c.parent_id = p.id
  )
  select t.id, t.on_date, t.label, m.name as merchant, -t.units as amount, a.symbol as currency,
         p.path as category, ac.name as account, t.note
  from transactions t
  join accounts ac on ac.id = t.account_id
  join assets a on a.id = t.asset_id
  left join merchants m on m.id = t.merchant_id
  left join paths p on p.id = t.category_id
  where t.kind = 'spending';

-- The plan as it stood in a month: its lines, and what each was meant to be.
create function plan_in(any_day date)
returns table (plan_item_id uuid, direction text, label text, monthly_amount numeric, category_id uuid)
language sql stable as $$
  select i.id, i.direction, i.label, h.monthly_amount, h.category_id
  from plan_items i
  join plans p on p.id = i.plan_id and p.is_current
  cross join lateral (
    select * from plan_item_history where plan_item_id = i.id and starts_on <= any_day order by starts_on desc limit 1
  ) h
  where h.monthly_amount is not null
$$;
