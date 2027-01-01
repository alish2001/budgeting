-- A bank connected through Plaid is a connection with its own `external_id`, and its
-- token is in `connection_keys`, sealed like a Lunch Money key.

-- Where the last read of its purchases stopped, so the next asks only for what's new.
alter table connections add column cursor text;
-- Plaid's id for the bank itself, to notice the same one being connected twice.
alter table connections add column institution_id text;
-- Older purchases are still on their way: Plaid gathers two years in the background.
alter table connections add column is_catching_up boolean not null default false;
