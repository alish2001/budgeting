-- The assistant costs money for every request, so it is off for everyone until someone
-- who may manage it turns it on. No row means off.
create table assistant_access (
  user_id uuid primary key references profiles (id) on delete cascade,
  is_on boolean not null default false,
  -- May turn it on and off for other people. Given from a terminal, never from the site.
  can_manage boolean not null default false,
  changed_at timestamptz not null default now()
);

-- What each request cost, in millionths of a US dollar. A row goes in before the request,
-- with the most it could come to, and is corrected afterwards: requests at the same time
-- can't slip past the limits together, and one that breaks off still counts.
create table assistant_usage (
  id uuid primary key default gen_random_uuid(),
  -- Kept without the person when they go, so the month still adds up.
  user_id uuid references profiles (id) on delete set null,
  at timestamptz not null default now(),
  model text not null,
  input_tokens integer,
  output_tokens integer,
  cost_micros bigint not null check (cost_micros >= 0)
);
create index on assistant_usage (at);

-- Only the server itself reads or writes these: `oversight_app` is given nothing, so
-- nobody can switch themselves on.
alter table assistant_access enable row level security;
alter table assistant_usage enable row level security;
