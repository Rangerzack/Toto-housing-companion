-- Anonymous visitors can read stored resources but never write them.
begin;
insert into range_resources (resource_id, state_code, county, category, raw) values ('1', 'OR', 'Jackson', 'utilities', '{"id":"1"}');
set local role anon;
do $$
begin
  if (select count(*) from range_resources) <> 1 then raise exception 'anon cannot read resources'; end if;
  begin
    insert into range_resources (resource_id, state_code, county, category, raw) values ('2', 'OR', 'Jackson', 'utilities', '{}');
    raise exception 'anon wrote a resource';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
