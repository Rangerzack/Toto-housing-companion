-- "I applied": the person's own note that they submitted an application on
-- an agency's website (the copy panel, web/copy-answers.js). Self-reported,
-- so the browser writes it directly; RLS scopes every row to auth.uid().
--
-- program_id is deliberately NOT a foreign key: load_data.py deletes and
-- reinserts programs, and a cascade would silently erase people's records.
--
-- Idempotent, like every migration here.

begin;

create table if not exists applied_programs (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references auth.users(id) on delete cascade,
    program_id text not null check (length(program_id) between 1 and 80),
    applied_at timestamptz not null default now(),
    unique (user_id, program_id)
);

create index if not exists idx_applied_user on applied_programs (user_id, applied_at desc);

alter table applied_programs enable row level security;

drop policy if exists "Own applied read"   on applied_programs;
drop policy if exists "Own applied insert" on applied_programs;
drop policy if exists "Own applied update" on applied_programs;
drop policy if exists "Own applied delete" on applied_programs;

create policy "Own applied read"   on applied_programs for select to authenticated using (auth.uid() = user_id);
create policy "Own applied insert" on applied_programs for insert to authenticated with check (auth.uid() = user_id);
create policy "Own applied update" on applied_programs for update to authenticated
    using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Own applied delete" on applied_programs for delete to authenticated using (auth.uid() = user_id);

grant select, insert, update, delete on applied_programs to authenticated;

commit;
