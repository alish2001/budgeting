-- Privacy, enforced by the database: even a query that forgets to say whose rows
-- it wants only ever sees one space's. Every request runs as `oversight_app` with
-- `app.user_id` set for that transaction (see `asUser` in src/backend/db.ts), which
-- works the same on any Postgres and through a connection pooler.

do $$ begin
  if not exists (select from pg_roles where rolname = 'oversight_app') then
    create role oversight_app nologin;
  end if;
  execute format('grant oversight_app to %I', current_user);
end $$;

grant usage on schema public to oversight_app;

-- For a table with a `space_id`: that space's members alone. A migration that adds
-- such a table calls this too, and a test fails if it forgets.
create function keep_in_space(t regclass) returns void language plpgsql as $$
begin
  execute format('alter table %s enable row level security', t);
  -- In a subquery, so it is worked out once instead of for every row.
  execute format(
    'create policy own_rows on %s for all to oversight_app
       using (space_id = (select app_space())) with check (space_id = (select app_space()))', t);
  execute format('grant select, insert, update, delete on %s to oversight_app', t);
end $$;

select keep_in_space(c.oid::regclass)
from pg_class c join pg_attribute a on a.attrelid = c.oid
where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  and a.attname = 'space_id' and not a.attisdropped and c.relname <> 'members';

alter table profiles enable row level security;
create policy own_profile on profiles for all to oversight_app
  using (id = (select app_user())) with check (id = (select app_user()));
grant select on profiles to oversight_app;

-- Joining a space is up to the server, so nobody can add themselves to one.
alter table members enable row level security;
create policy own_memberships on members for select to oversight_app using (user_id = (select app_user()));
grant select on members to oversight_app;

alter table spaces enable row level security;
create policy see_own on spaces for select to oversight_app
  using (id in (select space_id from members where user_id = (select app_user())));
create policy change_open on spaces for update to oversight_app
  using (id = (select app_space())) with check (id = (select app_space()));
grant select, update on spaces to oversight_app;

-- Shared assets can be read by all and changed by nobody but the system.
alter table assets enable row level security;
create policy see_shared_and_own on assets for select to oversight_app
  using (owner_id is null or owner_id = (select app_space()));
create policy add_own on assets for insert to oversight_app with check (owner_id = (select app_space()));
create policy change_own on assets for update to oversight_app
  using (owner_id = (select app_space())) with check (owner_id = (select app_space()));
create policy remove_own on assets for delete to oversight_app using (owner_id = (select app_space()));
grant select, insert, update, delete on assets to oversight_app;

do $$
declare t text;
begin
  foreach t in array array['prices', 'price_rules', 'asset_splits'] loop
    execute format('alter table %I enable row level security', t);
    -- Only assets this person may see come back from the subquery.
    execute format(
      'create policy see on %I for select to oversight_app using (asset_id in (select id from assets))', t);
    execute format(
      'create policy change_own on %I for all to oversight_app
         using (asset_id in (select id from assets where owner_id = (select app_space())))
         with check (asset_id in (select id from assets where owner_id = (select app_space())))', t);
    execute format('grant select, insert, update, delete on %I to oversight_app', t);
  end loop;
end $$;

grant select on products, asset_codes to oversight_app;
grant select on holdings, spending to oversight_app;
