-- Moves between someone's own accounts. Both sides of one share an `event_id`, as the two
-- lines of a trade already do.

-- The other side, when it isn't here as a line of its own: a payment to a card that no
-- source reads.
alter table transactions add column other_account_id uuid;
alter table transactions add foreign key (space_id, other_account_id)
  references accounts (space_id, id) on delete set null (other_account_id);
-- Whether an import has looked for the other side yet. Once it has, taking a pair apart lasts.
alter table transactions add column is_paired boolean not null default false;
create index transactions_event on transactions (space_id, event_id) where event_id is not null;

-- A shop's rule can say its lines are transfers, and where to.
alter table merchants add column is_transfer boolean not null default false;
alter table merchants add column other_account_id uuid;
alter table merchants add foreign key (space_id, other_account_id)
  references accounts (space_id, id) on delete set null (other_account_id);

alter table categories drop constraint categories_kind_check;
alter table categories add constraint categories_kind_check check (kind in ('spend', 'save', 'transfer'));

-- 'transfer' used to cover everything that wasn't spending. It now means a move, and
-- 'other' is what's left: money in that nobody named, or something left out by hand.
alter table transactions drop constraint transactions_kind_check;
alter table transactions add constraint transactions_kind_check check (kind in (
  'spending', 'income', 'transfer', 'trade', 'interest', 'fee', 'opening', 'adjustment', 'other'
));
with recursive source_categories as (
  select space_id, payload->>'name' as path, payload from source_records where kind = 'category'
  union all
  select s.space_id, s.path || ' › ' || (child->>'name'), child
  from source_categories s
  cross join lateral jsonb_array_elements(case when jsonb_typeof(s.payload->'children') = 'array' then s.payload->'children' else '[]' end) as child
)
update transactions t set kind = 'other'
where t.kind = 'transfer' and t.event_id is null
  -- Not in a category its source keeps for transfers.
  and not exists (
    select 1 from source_categories s
    where s.space_id = t.space_id and s.path = t.source_category and s.payload->>'exclude_from_totals' = 'true');

-- The same view as before, without what's in a category of transfers.
create or replace view spending with (security_invoker = true) as
  with recursive paths as (
    select id, name as path, kind from categories where parent_id is null
    union all
    select c.id, p.path || ' > ' || c.name, coalesce(c.kind, p.kind) from categories c join paths p on c.parent_id = p.id
  )
  select t.id, t.on_date, t.label, m.name as merchant, -t.units as amount, a.symbol as currency,
         p.path as category, ac.name as account, t.note
  from transactions t
  join accounts ac on ac.id = t.account_id
  join assets a on a.id = t.asset_id
  left join merchants m on m.id = t.merchant_id
  left join paths p on p.id = t.category_id
  where t.kind = 'spending' and p.kind is distinct from 'transfer';
