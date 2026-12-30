-- What each angle of the tags is called ("Need or want" for 'need'), in the order they
-- are offered. 'what' is the nested one and 'shop' a purchase's own shop, when its label
-- alone would say another; neither is listed here.
create table tag_angles (
  space_id uuid not null references spaces (id) on delete cascade,
  id text not null,
  label text not null,
  sort_order int not null default 0,
  primary key (space_id, id)
);
select keep_in_space('tag_angles');
