-- Starting over: everything of a space's goes, and nothing brings it back unasked.

-- The key is still saved, but nothing is read with it until the person imports again.
alter table connections add column is_paused boolean not null default false;
-- The first revision after starting over. A device that last saw an earlier one holds
-- what was wiped, and has to drop it instead of saving it again.
alter table plans add column fresh_from int;
