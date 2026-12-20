-- 0023: saved items survive data reloads, saving actually works, and Orange
-- County (CA) profiles can be saved.
--
-- 1. saved_opportunities / viewed_opportunities referenced programs with
--    ON DELETE CASCADE. load_data.py deletes and reinserts a state's programs
--    on every load, so each reload silently erased everyone's saved programs
--    and history. Same rule as 0017/0020: nothing a person owns may cascade
--    from programs. The program is still read live by its stable id.
-- 2. The client upserts with on_conflict=(user_id, kind, program_id,
--    listing_id), but the only unique index was an EXPRESSION index
--    (coalesce(program_id, listing_id)), which PostgREST's on_conflict cannot
--    name, so every save failed with 42P10. A stored generated ref_id column
--    gives the same one-row-per-thing rule as a plain unique constraint the
--    client can name: on_conflict=user_id,kind,ref_id.
-- 3. profiles.state allowed only OR and MN, though CA (Orange County) has
--    been selectable since 0021.

-- 1. No cascade from programs.
alter table saved_opportunities  drop constraint if exists saved_opportunities_program_id_fkey;
alter table viewed_opportunities drop constraint if exists viewed_opportunities_program_id_fkey;

-- 2. A nameable unique key.
alter table saved_opportunities
    add column if not exists ref_id text generated always as (coalesce(program_id, listing_id)) stored;
alter table viewed_opportunities
    add column if not exists ref_id text generated always as (coalesce(program_id, listing_id)) stored;

drop index if exists idx_saved_unique;
drop index if exists idx_viewed_unique;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'saved_opportunities_owner_ref_key') then
    alter table saved_opportunities
        add constraint saved_opportunities_owner_ref_key unique (user_id, kind, ref_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'viewed_opportunities_owner_ref_key') then
    alter table viewed_opportunities
        add constraint viewed_opportunities_owner_ref_key unique (user_id, kind, ref_id);
  end if;
end $$;

-- 3. CA profiles.
alter table profiles drop constraint if exists profiles_state_check;
alter table profiles add constraint profiles_state_check check (state in ('OR', 'MN', 'CA'));
