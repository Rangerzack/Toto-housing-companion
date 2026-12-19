-- E-signatures: the person's "ROI and E-signature release" and signed copies
-- of the forms they approve. See supabase/functions/toto-intake/sign.ts.
--
-- Like the rest of intake, people only READ these rows; the toto-intake
-- function writes them with the service role after checking the session, so
-- the audit record (when, from where, which release version) can't be edited
-- by the person it describes.
--
-- Idempotent, like every migration here.

begin;

-- One release per person. Signing again replaces it; withdrawing sets
-- revoked_at and stops any further signing.
create table if not exists signature_releases (
    user_id         uuid primary key references auth.users(id) on delete cascade,
    printed_name    text not null check (length(printed_name) between 2 and 100),
    method          text not null check (method in ('drawn', 'typed')),
    typed_text      text check (typed_text is null or length(typed_text) <= 100),
    image_path      text,
    release_version text not null,
    release_sha256  text not null,
    pdf_path        text not null,
    signed_at       timestamptz not null default now(),
    ip              text,
    user_agent      text,
    revoked_at      timestamptz,
    constraint release_has_signature check (
        (method = 'drawn' and image_path is not null) or (method = 'typed' and typed_text is not null)
    )
);

alter table signature_releases enable row level security;
drop policy if exists "Own release read" on signature_releases;
create policy "Own release read" on signature_releases
    for select to authenticated using (auth.uid() = user_id);

-- A signed copy sits beside the approved file; the unsigned one is kept.
alter table applications add column if not exists signed_file_path text;
alter table applications add column if not exists signed_at timestamptz;

-- 'sign' joins the per-action records.
alter table application_actions drop constraint if exists application_actions_action_check;
alter table application_actions add constraint application_actions_action_check
    check (action in ('approve', 'download', 'email', 'save', 'sign'));

commit;
