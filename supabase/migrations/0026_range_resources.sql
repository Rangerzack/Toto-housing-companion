-- Range Lab's resource directory (the API's /api/v1/resources), stored for
-- Annum's markets only (zack, 2026-12-21) and mixed into the program
-- catalogue by web/range-resources.js, each rated by how complete it is
-- (what it offers, who qualifies, how to reach them) rather than marked
-- verified or not.
--
-- Written only by the housing-sync edge function (service role, ?sync=
-- resources), one county + category at a time; `raw` is the API's own row.
-- Nothing references these tables, so a resync never touches saved data.
create table if not exists range_resources (
    resource_id text primary key,
    state_code  text not null,
    county      text not null,       -- the county the API was asked for
    category    text not null,       -- the API's category slug
    raw         jsonb not null,
    synced_at   timestamptz not null default now()
);

create index if not exists idx_range_resources_area on range_resources (state_code, county);

create table if not exists range_resource_sync (
    state_code   text not null,
    county       text not null,
    category     text not null,
    synced_at    timestamptz,
    attempted_at timestamptz,
    api_total    integer,
    stored       integer,
    last_error   text,
    primary key (state_code, county, category)
);

alter table range_resources enable row level security;
drop policy if exists "Public read access" on range_resources;
create policy "Public read access" on range_resources for select using (true);
grant select on range_resources to anon, authenticated;

alter table range_resource_sync enable row level security;
drop policy if exists "Public read access" on range_resource_sync;
create policy "Public read access" on range_resource_sync for select using (true);
grant select on range_resource_sync to anon, authenticated;
