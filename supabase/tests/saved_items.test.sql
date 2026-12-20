-- Checks for 0023_saved_items_and_ca.sql. Plain SQL: every check raises on failure.
-- Run by scripts/test_migrations.sh.
\set ON_ERROR_STOP on
insert into auth.users values ('00000000-0000-0000-0000-0000000000b1') on conflict do nothing;
insert into auth.users values ('00000000-0000-0000-0000-0000000000b2') on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false) is not null as as_b1 \gset

-- The upsert the client sends (on_conflict=user_id,kind,ref_id) must work,
-- including for a program id that is not in programs (no foreign key).
insert into saved_opportunities (user_id, kind, program_id) values (auth.uid(), 'program', 'NOT-LOADED-001')
    on conflict (user_id, kind, ref_id) do nothing;
insert into saved_opportunities (user_id, kind, program_id) values (auth.uid(), 'program', 'NOT-LOADED-001')
    on conflict (user_id, kind, ref_id) do nothing;
insert into saved_opportunities (user_id, kind, listing_id, snapshot) values (auth.uid(), 'listing', 'L1', '{"name":"x"}')
    on conflict (user_id, kind, ref_id) do nothing;
insert into viewed_opportunities (user_id, kind, program_id) values (auth.uid(), 'program', 'NOT-LOADED-001')
    on conflict (user_id, kind, ref_id) do update set viewed_at = excluded.viewed_at;
insert into viewed_opportunities (user_id, kind, program_id) values (auth.uid(), 'program', 'NOT-LOADED-001')
    on conflict (user_id, kind, ref_id) do update set viewed_at = excluded.viewed_at;
do $$ begin
  if (select count(*) from saved_opportunities) <> 2 then raise exception 'FAIL: saved upsert did not keep one row per thing'; end if;
  if (select count(*) from viewed_opportunities) <> 1 then raise exception 'FAIL: viewed upsert did not keep one row per thing'; end if;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', false) is not null as as_b2 \gset
do $$ begin
  if (select count(*) from saved_opportunities) <> 0 then raise exception 'FAIL: saw another person''s saved items'; end if;
end $$;
reset role;

-- Reloading programs must not erase saved items.
do $$ begin
  if exists (select 1 from information_schema.table_constraints
             where table_name in ('saved_opportunities', 'viewed_opportunities')
               and constraint_type = 'FOREIGN KEY' and constraint_name not like '%user_id%') then
    raise exception 'FAIL: saved/viewed still reference programs'; end if;
end $$;

-- CA profiles save; other states still refused.
insert into profiles (user_id) values ('00000000-0000-0000-0000-0000000000b1') on conflict do nothing;
update profiles set state = 'CA' where user_id = '00000000-0000-0000-0000-0000000000b1';
do $$ begin
  begin update profiles set state = 'TX' where user_id = '00000000-0000-0000-0000-0000000000b1';
        raise exception 'FAIL: accepted state TX';
  exception when check_violation then null; end;
end $$;

delete from saved_opportunities where user_id::text like '00000000-0000-0000-0000-0000000000b%';
delete from viewed_opportunities where user_id::text like '00000000-0000-0000-0000-0000000000b%';
\echo saved_items.test.sql: all checks passed
