-- Checks for 0024_plan_status.sql. Plain SQL: every check raises on failure.
\set ON_ERROR_STOP on
insert into auth.users values ('00000000-0000-0000-0000-0000000000c1') on conflict do nothing;
insert into auth.users values ('00000000-0000-0000-0000-0000000000c2') on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false) is not null as as_c1 \gset
insert into saved_opportunities (user_id, kind, program_id) values (auth.uid(), 'program', 'P-STATUS')
    on conflict (user_id, kind, ref_id) do nothing;
-- The PATCH the client sends.
update saved_opportunities set status = 'contacted', contact = 'Intake desk', follow_up_on = '2026-12-28',
    note = 'Call back after 2', updated_at = now()
    where kind = 'program' and program_id = 'P-STATUS';
do $$ begin
  if (select status from saved_opportunities where program_id = 'P-STATUS') <> 'contacted' then raise exception 'FAIL: status not saved'; end if;
  begin update saved_opportunities set status = 'eligible' where program_id = 'P-STATUS';
        raise exception 'FAIL: accepted an unknown status';
  exception when check_violation then null; end;
end $$;

-- Someone else cannot change it.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c2', false) is not null as as_c2 \gset
update saved_opportunities set status = 'approved' where program_id = 'P-STATUS';
reset role;
do $$ begin
  if (select status from saved_opportunities where program_id = 'P-STATUS') <> 'contacted' then raise exception 'FAIL: another person changed a status'; end if;
end $$;

delete from saved_opportunities where user_id::text like '00000000-0000-0000-0000-0000000000c%';
\echo 'plan_status.test.sql: all checks passed'
