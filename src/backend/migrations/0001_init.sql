-- Oversight's permanent storage. Plain Postgres 16+: no extensions, no provider features.
--
-- The one idea everything follows from: you hold UNITS of an ASSET in an ACCOUNT.
--   $4,200 in chequing      4200 units of CAD
--   a $900 card balance     -900 units of CAD
--   12.5 shares             12.5 units of that stock
--   a condo                 1 unit of "My condo"
-- What something is worth is always units x price, and a price can come from
-- anywhere: a market, a formula, or a person. Whoever works one out writes it to
-- `prices` or `balances`; nothing that reads has to know where it came from.

-- ---------------------------------------------------------------------------
-- People. Login lives in its own tables (or another service); only the id is shared.
-- ---------------------------------------------------------------------------

create table profiles (
  id uuid primary key,
  base_currency text not null default 'CAD',
  region text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- What exists: assets, their prices, and known financial products
-- ---------------------------------------------------------------------------

create table assets (
  id uuid primary key default gen_random_uuid(),
  -- Null means it is the same thing for everyone, like a share or a currency.
  owner_id uuid references profiles (id) on delete cascade,
  kind text not null check (kind in ('currency', 'stock', 'fund', 'crypto', 'property', 'vehicle', 'other')),
  symbol text,
  name text not null,
  -- The currency prices are given in. US dollars are what other currencies are priced in.
  quote text not null default 'CAD',
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  check (owner_id is not null or symbol is not null),
  check (kind <> 'currency' or (owner_id is null and quote = 'USD'))
);
create unique index assets_shared_symbol on assets (kind, symbol) where owner_id is null;
create index assets_owner on assets (owner_id) where owner_id is not null;

-- How to find a price nobody typed in. Read by the price sources in src/backend/oracles.
create table price_rules (
  asset_id uuid primary key references assets (id) on delete cascade,
  method text not null check (method in ('market', 'growth')),
  provider text,
  provider_symbol text,
  -- Yearly change in percent, for `growth`.
  annual_rate numeric,
  checked_at timestamptz,
  check (method <> 'market' or provider is not null),
  check (method <> 'growth' or annual_rate is not null)
);

create table prices (
  asset_id uuid not null references assets (id) on delete cascade,
  on_date date not null,
  price numeric not null check (price >= 0),
  source text not null,
  -- Worked out rather than seen. Safe to delete and work out again.
  is_estimate boolean not null default false,
  primary key (asset_id, on_date)
);

-- What a card or account is, once looked up. Shared, so it is only looked up once.
create table products (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  institution text not null,
  name text not null,
  country text not null default 'CA',
  -- Fees, reward rates, interest: whatever the source said.
  facts jsonb not null default '{}',
  source_url text,
  checked_on date,
  unique (institution, name, country)
);

-- ---------------------------------------------------------------------------
-- What a person has: accounts, and how much was in them
-- ---------------------------------------------------------------------------

create table accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  name text not null,
  institution text,
  kind text not null check (kind in (
    'chequing', 'savings', 'brokerage', 'retirement', 'wallet',
    'credit_card', 'line_of_credit', 'loan', 'mortgage',
    'property', 'vehicle', 'other', 'untracked'
  )),
  -- TFSA, RRSP, FHSA...
  wrapper text,
  product_id uuid references products (id) on delete set null,
  -- Before this it held nothing. Unset means history starts at the first record.
  opened_on date,
  closed_on date,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, id)
);

-- Interest, earned or charged, from a day on. A bank feed never includes it.
create table account_rates (
  user_id uuid not null,
  account_id uuid not null,
  starts_on date not null,
  annual_rate numeric not null,
  source text not null default 'person',
  primary key (account_id, starts_on),
  foreign key (user_id, account_id) references accounts (user_id, id) on delete cascade
);

-- Enough to rebuild a loan's whole history, and its future.
create table loan_terms (
  user_id uuid not null,
  account_id uuid primary key,
  principal numeric not null check (principal > 0),
  started_on date not null,
  payment numeric not null check (payment >= 0),
  payments_per_year int not null default 12 check (payments_per_year in (12, 24, 26, 52)),
  -- 2 for Canadian mortgages.
  compounds_per_year int not null default 12 check (compounds_per_year in (2, 12, 365)),
  -- The home or car it paid for.
  secured_by uuid references assets (id) on delete set null,
  foreign key (user_id, account_id) references accounts (user_id, id) on delete cascade
);

-- A statement of fact: at the end of this day, the account held this much.
create table balances (
  user_id uuid not null,
  account_id uuid not null,
  asset_id uuid not null references assets (id),
  on_date date not null,
  units numeric not null,
  source text not null,
  is_estimate boolean not null default false,
  primary key (account_id, asset_id, on_date),
  foreign key (user_id, account_id) references accounts (user_id, id) on delete cascade
);
create index balances_user on balances (user_id);

-- ---------------------------------------------------------------------------
-- Budget: categories belong to the person and outlive any one plan
-- ---------------------------------------------------------------------------

create table categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  parent_id uuid,
  name text not null,
  kind text check (kind in ('spend', 'save')),
  color text,
  icon text,
  sort_order int not null default 0,
  -- Out of the plan, but purchases still point at it.
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, parent_id) references categories (user_id, id)
    on delete set null (parent_id) deferrable initially deferred,
  check (parent_id <> id)
);
create index categories_parent on categories (user_id, parent_id);

create table plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  name text,
  is_current boolean not null default true,
  -- Assumptions and display choices, as the app keeps them.
  settings jsonb not null default '{}',
  -- Goes up with every save, so two devices can't silently overwrite each other.
  revision int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);
create unique index plans_one_current on plans (user_id) where is_current;

create table plan_categories (
  user_id uuid not null,
  plan_id uuid not null,
  category_id uuid not null,
  target_percentage numeric not null default 0,
  primary key (plan_id, category_id),
  foreign key (user_id, plan_id) references plans (user_id, id) on delete cascade,
  foreign key (user_id, category_id) references categories (user_id, id) on delete cascade
);

create table plan_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  plan_id uuid not null,
  category_id uuid,
  direction text not null check (direction in ('in', 'out')),
  label text not null,
  monthly_amount numeric not null,
  sort_order int not null default 0,
  -- The debt this pays off. Its balance is the account's, so it stays current.
  account_id uuid,
  repayment jsonb,
  -- A salary before tax, and the lines worked out from it.
  pay jsonb,
  from_pay jsonb,
  is_archived boolean not null default false,
  unique (user_id, id),
  foreign key (user_id, plan_id) references plans (user_id, id) on delete cascade,
  foreign key (user_id, category_id) references categories (user_id, id) on delete set null (category_id),
  foreign key (user_id, account_id) references accounts (user_id, id) on delete set null (account_id)
);
create index plan_items_plan on plan_items (plan_id);

-- Lab's what-ifs. Each kind has its own shape and none is ever searched, so they stay whole.
create table scenarios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  plan_id uuid not null,
  sort_order int not null default 0,
  label text not null,
  document jsonb not null,
  foreign key (user_id, plan_id) references plans (user_id, id) on delete cascade
);
create index scenarios_plan on scenarios (plan_id);

-- A saved plan is a photograph, not something to query, so it is kept whole too.
create table saved_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  name text not null,
  document jsonb not null,
  created_at timestamptz not null default now(),
  modified_at timestamptz not null default now()
);
create index saved_plans_user on saved_plans (user_id);

-- ---------------------------------------------------------------------------
-- What happened: one row per line on an account's statement
-- ---------------------------------------------------------------------------

create table merchants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  -- The same shop whatever the branch: "loblaws toronto".
  key text not null,
  name text not null,
  -- Where its purchases go unless told otherwise.
  category_id uuid,
  plan_item_id uuid,
  is_spending boolean not null default true,
  unique (user_id, key),
  unique (user_id, id),
  foreign key (user_id, category_id) references categories (user_id, id) on delete set null (category_id),
  foreign key (user_id, plan_item_id) references plan_items (user_id, id) on delete set null (plan_item_id)
);

create table transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  account_id uuid not null,
  asset_id uuid not null references assets (id),
  on_date date not null,
  -- Into the account is positive, so a purchase is negative.
  units numeric not null,
  kind text not null check (kind in (
    'spending', 'income', 'transfer', 'trade', 'interest', 'fee', 'opening', 'adjustment'
  )),
  label text not null default '',
  -- What a unit cost, for a trade.
  unit_price numeric,
  -- Two lines of one event: both sides of a transfer, or shares in and money out.
  event_id uuid,
  merchant_id uuid,
  category_id uuid,
  plan_item_id uuid,
  note text,
  source text not null default 'person',
  -- The source's own id, so importing twice changes nothing.
  external_id text,
  -- What the source calls it, such as "Food › Groceries".
  source_category text,
  created_at timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, account_id) references accounts (user_id, id) on delete cascade,
  foreign key (user_id, merchant_id) references merchants (user_id, id) on delete set null (merchant_id),
  foreign key (user_id, category_id) references categories (user_id, id) on delete set null (category_id),
  foreign key (user_id, plan_item_id) references plan_items (user_id, id) on delete set null (plan_item_id)
);
create unique index transactions_external on transactions (user_id, source, external_id)
  where external_id is not null;
create index transactions_position on transactions (account_id, asset_id, on_date) include (units);
create index transactions_recent on transactions (user_id, on_date desc);
create index transactions_category on transactions (user_id, category_id, on_date);
create index transactions_merchant on transactions (user_id, merchant_id);

-- ---------------------------------------------------------------------------
-- What it was about: tags in layers, usually from an AI, apart from the budget
-- ---------------------------------------------------------------------------

create table tags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  -- 'what' nests (Food > Eating out > Pizza); others are flat, like 'why' or 'who'.
  angle text not null default 'what',
  parent_id uuid,
  name text not null,
  unique (user_id, id),
  unique nulls not distinct (user_id, angle, parent_id, name),
  foreign key (user_id, parent_id) references tags (user_id, id) on delete cascade
);

-- A shop is described once; a purchase only where it differs from its shop.
create table merchant_tags (
  user_id uuid not null,
  merchant_id uuid not null,
  tag_id uuid not null,
  made_by text not null check (made_by in ('ai', 'person', 'rule')),
  is_unsure boolean not null default false,
  reason text,
  primary key (merchant_id, tag_id),
  foreign key (user_id, merchant_id) references merchants (user_id, id) on delete cascade,
  foreign key (user_id, tag_id) references tags (user_id, id) on delete cascade
);
create index merchant_tags_tag on merchant_tags (tag_id);

create table transaction_tags (
  user_id uuid not null,
  transaction_id uuid not null,
  tag_id uuid not null,
  made_by text not null check (made_by in ('ai', 'person', 'rule')),
  is_unsure boolean not null default false,
  reason text,
  primary key (transaction_id, tag_id),
  foreign key (user_id, transaction_id) references transactions (user_id, id) on delete cascade,
  foreign key (user_id, tag_id) references tags (user_id, id) on delete cascade
);
create index transaction_tags_tag on transaction_tags (tag_id);

-- ---------------------------------------------------------------------------
-- Where it came from
-- ---------------------------------------------------------------------------

create table connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  source text not null,
  label text,
  -- A name in a secret store. The key itself never goes in this database.
  secret_ref text,
  last_synced_at timestamptz,
  unique (user_id, id),
  unique (user_id, source)
);

-- One account can be fed by several sources.
create table account_links (
  user_id uuid not null,
  connection_id uuid not null,
  external_id text not null,
  account_id uuid not null,
  primary key (connection_id, external_id),
  foreign key (user_id, connection_id) references connections (user_id, id) on delete cascade,
  foreign key (user_id, account_id) references accounts (user_id, id) on delete cascade
);

create table imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  connection_id uuid not null,
  finished_at timestamptz not null default now(),
  counts jsonb not null default '{}',
  foreign key (user_id, connection_id) references connections (user_id, id) on delete cascade
);

-- What the app calls a row when that isn't its uuid, such as "lunchmoney:123". The
-- app needs it back unchanged to recognize the same thing in its next import.
create table app_ids (
  user_id uuid not null references profiles (id) on delete cascade,
  id uuid not null,
  app_id text not null,
  primary key (user_id, id)
);
