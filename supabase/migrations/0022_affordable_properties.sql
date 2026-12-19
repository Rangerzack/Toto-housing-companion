-- Income-restricted apartments (tax credit, HUD-assisted, USDA, public
-- housing) from the Oregon and Minnesota Affordable Rental Housing Databases
-- (built 2026-10, Range Lab research). Unlike programs these are places: a
-- person applies to the property and joins its waitlist.
--
-- Loaded by scripts/load_affordable.py (load-affordable workflow), which
-- replaces the table from data/affordable_properties.csv. Nothing references
-- it, so a reload never touches anyone's saved data.
create table if not exists affordable_properties (
    property_id        text primary key,
    state_code         text not null,
    county             text not null,
    city               text,
    property_name      text not null,
    street_address     text,
    zip                text,
    directory_class    text,
    program_categories text,
    population_served  text,
    senior_only        boolean not null default false,
    disability_focus   boolean not null default false,
    -- The highest AMI tier the property serves, from its published unit mix,
    -- else from its program (tax credit 60%, HUD/USDA/public housing 80%).
    -- NULL when neither says, and then nobody is screened out on income.
    income_tier_pct    numeric,
    income_tier_basis  text,
    rent_type          text,
    total_units        integer,
    bedroom_mix        text,
    waitlist_status    text,
    waitlist_estimate  text,
    application_url    text,
    application_method text,
    phone              text,
    email              text,
    webpage            text,
    how_to_monitor     text,
    last_checked       date,
    lat                numeric,
    lng                numeric
);

create index if not exists idx_affordable_area on affordable_properties (state_code, county);

alter table affordable_properties enable row level security;
drop policy if exists "Public read access" on affordable_properties;
create policy "Public read access" on affordable_properties for select using (true);
grant select on affordable_properties to anon, authenticated;
