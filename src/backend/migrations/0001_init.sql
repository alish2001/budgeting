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
--
-- Rules that keep it easy to add to:
--   Facts are kept as they were given: imports whole, prices and units as of their day.
--   Anything that can change over time has a date, and the latest one before a day counts.
--   What is worked out is marked, and never mixed up with what somebody said.
--   Reading goes through the functions and views in 0002, so tables can change behind them.

-- ---------------------------------------------------------------------------
-- People. Login lives in its own tables (or another service); only the id is shared.
-- ---------------------------------------------------------------------------

create table profiles (
  id uuid primary key,
  created_at timestamptz not null default now()
);

-- Whose money it is. Everyone starts with a space of their own; sharing finances
-- means a second member, not a different kind of data.
create table spaces (
  id uuid primary key default gen_random_uuid(),
  name text,
  base_currency text not null default 'CAD',
  region text,
  created_at timestamptz not null default now()
);

create table members (
  space_id uuid not null references spaces (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (user_id, space_id)
);
create index members_space on members (space_id);

-- ---------------------------------------------------------------------------
-- What exists: assets, their prices, and known financial products
-- ---------------------------------------------------------------------------

create table assets (
  id uuid primary key default gen_random_uuid(),
  -- Null means it is the same thing for everyone, like a share or a currency.
  owner_id uuid references spaces (id) on delete cascade,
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
create unique index assets_currency on assets (symbol) where kind = 'currency';
create index assets_owner on assets (owner_id) where owner_id is not null;

-- What others call a shared asset: a ticker on one exchange, a coin, an ISIN. Tickers
-- change hands and repeat between exchanges, so one is only a name, never the identity.
create table asset_codes (
  -- 'stock' or 'crypto' when that is all a source says, otherwise 'XTSE', 'isin'...
  scheme text not null,
  code text not null,
  asset_id uuid not null references assets (id) on delete cascade,
  primary key (scheme, code)
);
create index asset_codes_asset on asset_codes (asset_id);

-- How to find a price nobody typed in. Read by the price sources in src/backend/prices.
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

-- One share became several. Units and prices are always kept as they were on their
-- day, and `holding_history` lines them up across a split. A source that adjusts its
-- old prices for later splits has to undo that before writing them here.
create table asset_splits (
  asset_id uuid not null references assets (id) on delete cascade,
  -- The first day at the new count.
  on_date date not null,
  -- 3 for three-for-one, 0.1 for one-for-ten.
  ratio numeric not null check (ratio > 0),
  primary key (asset_id, on_date)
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
  space_id uuid not null references spaces (id) on delete cascade,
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
  unique (space_id, id)
);

-- Interest, earned or charged, from a day on. A bank feed never includes it.
create table account_rates (
  space_id uuid not null,
  account_id uuid not null,
  starts_on date not null,
  annual_rate numeric not null,
  source text not null default 'person',
  primary key (account_id, starts_on),
  foreign key (space_id, account_id) references accounts (space_id, id) on delete cascade
);

-- With its payments and rates, enough to rebuild a loan's whole history, and its future.
create table loan_terms (
  space_id uuid not null,
  account_id uuid primary key,
  principal numeric not null check (principal > 0),
  started_on date not null,
  -- 2 for Canadian mortgages.
  compounds_per_year int not null default 12 check (compounds_per_year in (2, 12, 365)),
  -- The home or car it paid for.
  secured_by uuid references assets (id) on delete set null,
  foreign key (space_id, account_id) references accounts (space_id, id) on delete cascade
);

-- What gets paid, from a day on: a renewed mortgage is one more row here and one in
-- `account_rates`.
create table loan_payments (
  space_id uuid not null,
  account_id uuid not null references loan_terms (account_id) on delete cascade,
  starts_on date not null,
  payment numeric not null check (payment >= 0),
  payments_per_year int not null default 12 check (payments_per_year in (12, 24, 26, 52)),
  primary key (account_id, starts_on),
  foreign key (space_id, account_id) references accounts (space_id, id) on delete cascade
);

-- A statement of fact: at the end of this day, the account held this much.
create table balances (
  space_id uuid not null,
  account_id uuid not null,
  asset_id uuid not null references assets (id),
  on_date date not null,
  units numeric not null,
  source text not null,
  is_estimate boolean not null default false,
  primary key (account_id, asset_id, on_date),
  foreign key (space_id, account_id) references accounts (space_id, id) on delete cascade
);
create index balances_space on balances (space_id);

-- ---------------------------------------------------------------------------
-- Budget: categories belong to the space and outlive any one plan
-- ---------------------------------------------------------------------------

create table categories (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces (id) on delete cascade,
  parent_id uuid,
  name text not null,
  kind text check (kind in ('spend', 'save')),
  color text,
  icon text,
  sort_order int not null default 0,
  -- Out of the plan, but purchases still point at it.
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (space_id, id),
  foreign key (space_id, parent_id) references categories (space_id, id)
    on delete set null (parent_id) deferrable initially deferred,
  check (parent_id <> id)
);
create index categories_parent on categories (space_id, parent_id);

create table plans (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces (id) on delete cascade,
  name text,
  is_current boolean not null default true,
  -- Assumptions and display choices, as the app keeps them.
  settings jsonb not null default '{}',
  -- Goes up with every save, so two devices can't silently overwrite each other.
  revision int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (space_id, id)
);
create unique index plans_one_current on plans (space_id) where is_current;

create table plan_categories (
  space_id uuid not null,
  plan_id uuid not null,
  category_id uuid not null,
  target_percentage numeric not null default 0,
  primary key (plan_id, category_id),
  foreign key (space_id, plan_id) references plans (space_id, id) on delete cascade,
  foreign key (space_id, category_id) references categories (space_id, id) on delete cascade
);

create table plan_items (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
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
  unique (space_id, id),
  foreign key (space_id, plan_id) references plans (space_id, id) on delete cascade,
  foreign key (space_id, category_id) references categories (space_id, id) on delete set null (category_id),
  foreign key (space_id, account_id) references accounts (space_id, id) on delete set null (account_id)
);
create index plan_items_plan on plan_items (plan_id);

-- What the plan said each month, as `plan_items` only knows the latest. One row when
-- something changes, so "did I stick to March's plan?" has an answer.
create table plan_item_history (
  space_id uuid not null,
  plan_item_id uuid not null,
  -- The first of the month it counts from.
  starts_on date not null check (extract(day from starts_on) = 1),
  -- Null once it left the plan.
  monthly_amount numeric,
  category_id uuid,
  primary key (plan_item_id, starts_on),
  foreign key (space_id, plan_item_id) references plan_items (space_id, id) on delete cascade,
  foreign key (space_id, category_id) references categories (space_id, id) on delete set null (category_id)
);

-- Lab's what-ifs. Each kind has its own shape and none is ever searched, so they stay whole.
create table scenarios (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
  plan_id uuid not null,
  sort_order int not null default 0,
  label text not null,
  document jsonb not null,
  foreign key (space_id, plan_id) references plans (space_id, id) on delete cascade
);
create index scenarios_plan on scenarios (plan_id);

-- A saved plan is a photograph, not something to query, so it is kept whole too.
create table saved_plans (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces (id) on delete cascade,
  name text not null,
  document jsonb not null,
  created_at timestamptz not null default now(),
  modified_at timestamptz not null default now()
);
create index saved_plans_space on saved_plans (space_id);

-- ---------------------------------------------------------------------------
-- What happened: one row per line on an account's statement
-- ---------------------------------------------------------------------------

create table merchants (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces (id) on delete cascade,
  -- The same shop whatever the branch: "loblaws toronto".
  key text not null,
  name text not null,
  -- Where its purchases go unless told otherwise.
  category_id uuid,
  plan_item_id uuid,
  is_spending boolean not null default true,
  unique (space_id, key),
  unique (space_id, id),
  foreign key (space_id, category_id) references categories (space_id, id) on delete set null (category_id),
  foreign key (space_id, plan_item_id) references plan_items (space_id, id) on delete set null (plan_item_id)
);

create table transactions (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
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
  -- Who chose the category, so sorting again by rule or AI can leave a person's choice alone.
  sorted_by text check (sorted_by in ('person', 'rule', 'ai', 'source')),
  note text,
  -- What the source calls it, such as "Food › Groceries".
  source_category text,
  created_at timestamptz not null default now(),
  unique (space_id, id),
  foreign key (space_id, account_id) references accounts (space_id, id) on delete cascade,
  foreign key (space_id, merchant_id) references merchants (space_id, id) on delete set null (merchant_id),
  foreign key (space_id, category_id) references categories (space_id, id) on delete set null (category_id),
  foreign key (space_id, plan_item_id) references plan_items (space_id, id) on delete set null (plan_item_id)
);
create index transactions_position on transactions (account_id, asset_id, on_date) include (units);
create index transactions_recent on transactions (space_id, on_date desc);
create index transactions_category on transactions (space_id, category_id, on_date);
create index transactions_merchant on transactions (space_id, merchant_id);

-- ---------------------------------------------------------------------------
-- What it was about: tags in layers, usually from an AI, apart from the budget
-- ---------------------------------------------------------------------------

create table tags (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces (id) on delete cascade,
  -- 'what' nests (Food > Eating out > Pizza); others are flat, like 'why' or 'who'.
  angle text not null default 'what',
  parent_id uuid,
  name text not null,
  unique (space_id, id),
  unique nulls not distinct (space_id, angle, parent_id, name),
  foreign key (space_id, parent_id) references tags (space_id, id) on delete cascade
);

-- A shop is described once; a purchase only where it differs from its shop.
create table merchant_tags (
  space_id uuid not null,
  merchant_id uuid not null,
  tag_id uuid not null,
  made_by text not null check (made_by in ('ai', 'person', 'rule')),
  is_unsure boolean not null default false,
  reason text,
  primary key (merchant_id, tag_id),
  foreign key (space_id, merchant_id) references merchants (space_id, id) on delete cascade,
  foreign key (space_id, tag_id) references tags (space_id, id) on delete cascade
);
create index merchant_tags_tag on merchant_tags (tag_id);

create table transaction_tags (
  space_id uuid not null,
  transaction_id uuid not null,
  tag_id uuid not null,
  made_by text not null check (made_by in ('ai', 'person', 'rule')),
  is_unsure boolean not null default false,
  reason text,
  primary key (transaction_id, tag_id),
  foreign key (space_id, transaction_id) references transactions (space_id, id) on delete cascade,
  foreign key (space_id, tag_id) references tags (space_id, id) on delete cascade
);
create index transaction_tags_tag on transaction_tags (tag_id);

-- ---------------------------------------------------------------------------
-- Where it came from
-- ---------------------------------------------------------------------------

create table connections (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces (id) on delete cascade,
  -- 'lunch-money', 'plaid', 'csv', 'email'...
  source text not null,
  -- Which login at the source, for one that has several: Plaid has one for each bank.
  external_id text not null default '',
  label text,
  -- A name in a secret store. The key itself never goes in this database.
  secret_ref text,
  last_synced_at timestamptz,
  unique (space_id, id),
  unique (space_id, source, external_id)
);

-- Everything a source ever said, word for word, and what it became. Fields nobody
-- reads yet are still here when a feature needs them. Several records can point at one
-- row: the same purchase from a bank file and from Plaid, or a receipt from an email.
-- One that points at nothing was removed by the person, and isn't brought back.
create table source_records (
  space_id uuid not null,
  connection_id uuid not null,
  -- 'account', 'transaction', and later 'receipt', 'email'...
  kind text not null,
  external_id text not null,
  payload jsonb,
  account_id uuid,
  transaction_id uuid,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (connection_id, kind, external_id),
  foreign key (space_id, connection_id) references connections (space_id, id) on delete cascade,
  foreign key (space_id, account_id) references accounts (space_id, id) on delete set null (account_id),
  foreign key (space_id, transaction_id) references transactions (space_id, id) on delete set null (transaction_id)
);
create index source_records_transaction on source_records (space_id, transaction_id) where transaction_id is not null;
create index source_records_account on source_records (space_id, account_id) where account_id is not null;

create table imports (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
  connection_id uuid not null,
  finished_at timestamptz not null default now(),
  counts jsonb not null default '{}',
  foreign key (space_id, connection_id) references connections (space_id, id) on delete cascade
);

-- What the app calls a row when that isn't its uuid. Old plans have such ids, and
-- the app needs them back unchanged.
create table app_ids (
  space_id uuid not null references spaces (id) on delete cascade,
  id uuid not null,
  app_id text not null,
  primary key (space_id, id)
);
