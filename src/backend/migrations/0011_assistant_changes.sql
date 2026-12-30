-- The assistant's questions and changes run here instead of in the browser.

-- `merchant_id` is what shops are grouped and sorted by, and only imports filled it in. The
-- app works out a shop from the label (`merchantKey`), so a changed label makes it unknown
-- again and `nameMerchants` fills in whatever is unknown before it's needed.
create function forget_merchant() returns trigger language plpgsql as $$
begin
  new.merchant_id := null;
  return new;
end $$;
create trigger label_changed before update of label on transactions for each row
  when (new.label is distinct from old.label and new.merchant_id is not distinct from old.merchant_id)
  execute function forget_merchant();
create index transactions_without_merchant on transactions (space_id) where merchant_id is null;

-- One change the assistant made to purchases, kept for a week so it can be undone and
-- redone. The id comes from the browser: asking for the same one again changes nothing.
create table purchase_changes (
  id uuid not null,
  space_id uuid not null references spaces (id) on delete cascade,
  made_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  is_undone boolean not null default false,
  -- What was said about it, for whoever asks again.
  outcome jsonb not null,
  -- Shops and purchases whose rule or description changed: [{key | id, before, after}].
  words jsonb not null default '[]',
  primary key (space_id, id)
);
create index purchase_changes_expired on purchase_changes (expires_at);

-- Purchases that went from one state to another, together: thousands from one shop are one
-- row. A purchase can be in several steps, which are taken back last one first.
create table purchase_change_rows (
  id bigint generated always as identity primary key,
  space_id uuid not null,
  change_id uuid not null,
  step smallint not null,
  ids uuid[] not null,
  before jsonb not null,
  after jsonb not null,
  foreign key (space_id, change_id) references purchase_changes (space_id, id) on delete cascade
);
create index purchase_change_rows_change on purchase_change_rows (space_id, change_id);

select keep_in_space('purchase_changes');
select keep_in_space('purchase_change_rows');
