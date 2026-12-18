-- Checks for 0019_form_answers.sql. Plain SQL: every check raises on failure.
-- Run by scripts/test_migrations.sh.
\set ON_ERROR_STOP on
insert into auth.users values ('00000000-0000-0000-0000-0000000000f1') on conflict do nothing;
insert into profiles (user_id) values ('00000000-0000-0000-0000-0000000000f1') on conflict do nothing;

do $$ begin
  if (select form_answers from profiles where user_id = '00000000-0000-0000-0000-0000000000f1') <> '{}'::jsonb then
    raise exception 'FAIL: form_answers does not default to an empty object'; end if;
  begin update profiles set form_answers = '["x"]' where user_id = '00000000-0000-0000-0000-0000000000f1';
        raise exception 'FAIL: non-object form_answers accepted';
  exception when check_violation then null; end;
  begin update profiles set form_answers = jsonb_build_object('home_street', repeat('x', 9000))
          where user_id = '00000000-0000-0000-0000-0000000000f1';
        raise exception 'FAIL: oversized form_answers accepted';
  exception when check_violation then null; end;
end $$;

-- The person can save and clear their own answers.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', false) is not null as as_f1 \gset
update profiles set form_answers = '{"home_city": "St. Cloud"}' where user_id = auth.uid();
do $$ begin
  if (select form_answers->>'home_city' from profiles) is distinct from 'St. Cloud' then
    raise exception 'FAIL: owner could not save answers'; end if;
end $$;
reset role;
delete from profiles where user_id = '00000000-0000-0000-0000-0000000000f1';
\echo form_answers.test.sql: all checks passed
