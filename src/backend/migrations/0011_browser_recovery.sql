-- Exact copies from the old local-first client. Never mixed into the active plan.
create table browser_recovery (
  space_id uuid not null references spaces(id) on delete cascade,
  snapshot text not null,
  part int not null,
  parts int not null,
  payload text not null,
  primary key (space_id, snapshot, part)
);
select keep_in_space('browser_recovery');
