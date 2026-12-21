-- Anonymous visitors can read stored listings but never write them.
begin;
insert into rental_listings (listing_id, state_code, city, raw) values ('1', 'OR', 'Medford', '{"id":1}');
set local role anon;
do $$
begin
  if (select count(*) from rental_listings) <> 1 then raise exception 'anon cannot read listings'; end if;
  begin
    insert into rental_listings (listing_id, state_code, city, raw) values ('2', 'OR', 'Medford', '{}');
    raise exception 'anon wrote a listing';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into rental_sync_cities (state_code, city) values ('OR', 'Medford');
    raise exception 'anon wrote sync state';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
