-- Checks for 0020_applied_programs.sql. Plain SQL: every check raises on failure.
-- Run by scripts/test_migrations.sh.
\set ON_ERROR_STOP on
insert into auth.users values ('00000000-0000-0000-0000-0000000000a1') on conflict do nothing;
insert into auth.users values ('00000000-0000-0000-0000-0000000000a2') on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false) is not null as as_a1 \gset
insert into applied_programs (user_id, program_id) values (auth.uid(), 'ACCESS-RENT-OR-001');
do $$ begin
  if (select count(*) from applied_programs) <> 1 then raise exception 'FAIL: owner cannot see own record'; end if;
  begin insert into applied_programs (user_id, program_id) values ('00000000-0000-0000-0000-0000000000a2', 'X');
        raise exception 'FAIL: wrote a record for someone else';
  exception when insufficient_privilege or check_violation then null; end;
  begin insert into applied_programs (user_id, program_id) values (auth.uid(), 'ACCESS-RENT-OR-001');
        raise exception 'FAIL: duplicate record accepted';
  exception when unique_violation then null; end;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false) is not null as as_a2 \gset
do $$ begin
  if (select count(*) from applied_programs) <> 0 then raise exception 'FAIL: saw another person''s record'; end if;
end $$;
delete from applied_programs;
reset role;
do $$ begin
  if (select count(*) from applied_programs) <> 1 then raise exception 'FAIL: another person deleted a record'; end if;
end $$;

-- Reloading programs must not erase it (no foreign key to programs).
do $$ begin
  if exists (select 1 from information_schema.table_constraints
             where table_name = 'applied_programs' and constraint_type = 'FOREIGN KEY'
               and constraint_name not like '%user_id%') then
    raise exception 'FAIL: applied_programs has a foreign key besides user_id'; end if;
end $$;
delete from applied_programs;
\echo applied.test.sql: all checks passed
