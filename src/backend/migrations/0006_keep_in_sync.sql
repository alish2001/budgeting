-- A source that is read again by itself, such as Lunch Money with a saved key.

-- How far back it is read. Fixed, so what is here only grows.
alter table connections add column reads_since date;
-- Why the last try failed, until one works: 'key' when the key was refused.
alter table connections add column problem text;

-- The key itself, encrypted with a secret that is only in the server's settings (see
-- src/backend/vault.ts). `oversight_app` is given no access, so nothing that runs as a
-- person can read it, not even their own.
create table connection_keys (
  connection_id uuid primary key references connections (id) on delete cascade,
  sealed text not null,
  created_at timestamptz not null default now()
);
alter table connection_keys enable row level security;
comment on column connections.secret_ref is 'Unused: see connection_keys';

-- What the source says it came to in the space's own currency, when it was in another.
alter table transactions add column base_units numeric;

-- Everything is priced through US dollars, so without any rate a new database would say
-- Canadian dollars are worth nothing. This stands until the central bank's rates arrive.
with currencies as (
  insert into assets (kind, symbol, name, quote) values ('currency', 'CAD', 'CAD', 'USD'), ('currency', 'USD', 'USD', 'USD')
  on conflict do nothing returning id, symbol
)
insert into asset_codes (scheme, code, asset_id) select 'currency', symbol, id from currencies on conflict do nothing;

insert into prices (asset_id, on_date, price, source, is_estimate)
  select id, '1990-01-01', 0.75, 'placeholder', true from assets where kind = 'currency' and symbol = 'CAD'
  on conflict do nothing;
insert into price_rules (asset_id, method, provider, provider_symbol)
  select id, 'market', 'bank-of-canada', 'FXUSDCAD' from assets where kind = 'currency' and symbol = 'CAD'
  on conflict do nothing;
