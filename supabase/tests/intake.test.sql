-- RLS and constraint checks for 0017_intake.sql. Plain SQL: every check
-- raises on failure. Run by scripts/test_migrations.sh.
\set ON_ERROR_STOP on
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
insert into programs (program_id, program_name) values ('EAP-TEST', 'Energy Assistance');
insert into applications (id, user_id, program_id, program_name, route, preview, preview_hash) values
  ('10000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000a', 'EAP-TEST', 'EA', 'packet', '{}', 'h'),
  ('10000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'EAP-TEST', 'EA', 'packet', '{}', 'h');
insert into application_actions (application_id, action, idempotency_key) values
  ('10000000-0000-0000-0000-00000000000b', 'email', 'key-b-0001');
insert into storage.objects (bucket_id, name) values
  ('applications', '00000000-0000-0000-0000-00000000000a/x.pdf'),
  ('applications', '00000000-0000-0000-0000-00000000000b/y.pdf');

do $$ begin
  begin insert into program_delivery (program_id, route) values ('EAP-TEST', 'fax');
        raise exception 'FAIL: route fax accepted';
  exception when check_violation then null; end;
  begin insert into application_actions (application_id, action, idempotency_key)
        values ('10000000-0000-0000-0000-00000000000b', 'email', 'key-b-0001');
        raise exception 'FAIL: duplicate action key accepted';
  exception when unique_violation then null; end;
  begin update applications set status = 'approved' where id = '10000000-0000-0000-0000-00000000000a';
        raise exception 'FAIL: approval without a hash accepted';
  exception when check_violation then null; end;
  begin insert into program_delivery (program_id, route) values ('EAP-TEST', 'form');
        raise exception 'FAIL: form route without a form file accepted';
  exception when check_violation then null; end;
  -- A catalogue reload must not take anyone's application with it.
  delete from programs where program_id = 'EAP-TEST';
  if (select count(*) from applications) <> 2 then raise exception 'FAIL: reload deleted applications'; end if;
  insert into programs (program_id, program_name) values ('EAP-TEST', 'Energy Assistance');
  if (select public from storage.buckets where id = 'applications') then
    raise exception 'FAIL: applications bucket is public'; end if;
end $$;

-- As user A.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as as_user_a \gset
do $$ begin
  if (select count(*) from applications) <> 1 then raise exception 'FAIL: A sees others applications'; end if;
  if exists (select 1 from applications where user_id <> auth.uid()) then raise exception 'FAIL: A sees B'; end if;
  if (select count(*) from application_actions) <> 0 then raise exception 'FAIL: A sees B actions'; end if;
  if (select count(*) from storage.objects) <> 1 then raise exception 'FAIL: A sees B files'; end if;
  begin insert into applications (user_id, program_id, program_name, route, preview, preview_hash)
        values (auth.uid(), 'EAP-TEST', 'EA', 'packet', '{}', 'h');
        raise exception 'FAIL: client inserted an application directly';
  exception when insufficient_privilege then null; end;
  begin insert into storage.objects (bucket_id, name) values ('applications', '00000000-0000-0000-0000-00000000000a/z.pdf');
        raise exception 'FAIL: client wrote to the applications bucket';
  exception when insufficient_privilege then null; end;
  begin insert into assistant_messages (user_id, role, content) values (auth.uid(), 'user', 'unredacted');
        raise exception 'FAIL: client wrote chat history directly';
  exception when insufficient_privilege then null; end;
  begin insert into profile_consent (user_id, screening_and_forms) values ('00000000-0000-0000-0000-00000000000b', true);
        raise exception 'FAIL: A consented for B';
  exception when insufficient_privilege then null; end;
  insert into profile_consent (user_id, screening_and_forms) values (auth.uid(), true);
  update applications set approved_recipient = 'stranger@example.com';
  if exists (select 1 from applications where approved_recipient is not null) then
    raise exception 'FAIL: client changed approved_recipient'; end if;
  if (select count(*) from program_delivery) < 0 then raise exception 'unreachable'; end if;
end $$;
reset role;
\echo intake.test.sql: all checks passed
