-- RLS and constraint checks for 0018_esign.sql. Plain SQL: every check
-- raises on failure. Run by scripts/test_migrations.sh.
\set ON_ERROR_STOP on
insert into auth.users values ('00000000-0000-0000-0000-0000000000e1'), ('00000000-0000-0000-0000-0000000000e2')
  on conflict do nothing;
insert into signature_releases (user_id, printed_name, method, typed_text, release_version, release_sha256, pdf_path) values
  ('00000000-0000-0000-0000-0000000000e1', 'Ana Test', 'typed', 'Ana Test', 'v', 'h', 'e1/r.pdf'),
  ('00000000-0000-0000-0000-0000000000e2', 'Bo Test', 'typed', 'Bo Test', 'v', 'h', 'e2/r.pdf');
insert into applications (id, user_id, program_id, program_name, route, preview, preview_hash) values
  ('20000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e1', 'EAP-E', 'EA', 'form', '{}', 'h');

do $$ begin
  begin insert into signature_releases (user_id, printed_name, method, release_version, release_sha256, pdf_path)
        values ('00000000-0000-0000-0000-0000000000e2', 'No Sig', 'drawn', 'v', 'h', 'p');
        raise exception 'FAIL: drawn release without an image accepted';
  exception when check_violation then null; end;
  insert into application_actions (application_id, action, idempotency_key)
    values ('20000000-0000-0000-0000-0000000000e1', 'sign', 'sign-key-0001');
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e1', false) is not null as as_e1 \gset
do $$ begin
  if (select count(*) from signature_releases) <> 1 then raise exception 'FAIL: user sees another release'; end if;
  begin insert into signature_releases (user_id, printed_name, method, typed_text, release_version, release_sha256, pdf_path)
        values (auth.uid(), 'Forged', 'typed', 'Forged', 'v', 'h', 'p');
        raise exception 'FAIL: client wrote its own release';
  exception when insufficient_privilege or unique_violation then null; end;
  update signature_releases set signed_at = now() - interval '5 years', revoked_at = null;
  if exists (select 1 from signature_releases where signed_at < now() - interval '1 year') then
    raise exception 'FAIL: client edited its release audit record'; end if;
end $$;
reset role;
-- Leave the shared test database as other test files expect it.
delete from applications where id = '20000000-0000-0000-0000-0000000000e1';
delete from signature_releases;
\echo esign.test.sql: all checks passed
