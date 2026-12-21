-- Rental listings from Range Lab's Housing Data API, stored so a search reads
-- every listing in the person's area at once. The API has no county filter,
-- serves 20 rows a page and throttles at about a minute's worth of pages, so
-- reading a five-county market live (about 1,400 listings, 100+ requests)
-- came back partial (zack chose a stored table, 2026-12-21).
--
-- Written only by the housing-sync edge function (service role), which walks
-- the cities in web/config.js CITY_COUNTIES a batch at a time, oldest first.
-- `raw` is the API's own row, so web/housing.js normalizes it unchanged.
-- Nothing references these tables, so a resync never touches saved data.
create table if not exists rental_listings (
    listing_id  text not null,
    state_code  text not null,
    city        text not null,      -- the city name the API was asked for
    raw         jsonb not null,
    synced_at   timestamptz not null default now(),
    primary key (state_code, listing_id)
);

create index if not exists idx_rental_listings_city on rental_listings (state_code, city);

-- One row per city the sync walks: when it was last read in full, and what
-- the API said it held.
create table if not exists rental_sync_cities (
    state_code  text not null,
    city        text not null,
    synced_at   timestamptz,        -- last complete read; null = never
    attempted_at timestamptz,
    api_total   integer,
    stored      integer,
    last_error  text,
    primary key (state_code, city)
);

alter table rental_listings enable row level security;
drop policy if exists "Public read access" on rental_listings;
create policy "Public read access" on rental_listings for select using (true);
grant select on rental_listings to anon, authenticated;

alter table rental_sync_cities enable row level security;
drop policy if exists "Public read access" on rental_sync_cities;
create policy "Public read access" on rental_sync_cities for select using (true);
grant select on rental_sync_cities to anon, authenticated;
