-- Intake: delivery routes, form audit, applications, per-action records,
-- consent and the assistant's chat log.
--
-- Everything the screener needed so far was public reference data or the
-- person's own profile. Intake adds records that leave the system (a filled
-- form, an email), so two rules shape this file:
--
--   * People READ their own rows through row-level security, but every WRITE
--     to applications, application_actions and assistant_messages goes
--     through the toto-intake / toto-assistant edge functions with the
--     service role, after they have verified the session and checked
--     ownership. A client that could write approved_recipient itself could
--     make Toto email a stranger; one that could write assistant_messages
--     could skip redaction.
--   * Every action that has an effect outside the database (approve,
--     download, email, save) gets its own row and its own idempotency key, so
--     a retry repeats nothing.
--
-- Idempotent, like every migration here.

begin;

-- ---------------------------------------------------------------------------
-- Form audit (scripts/audit_forms.py fills these)
-- ---------------------------------------------------------------------------
alter table forms add column if not exists form_kind text not null default 'unknown';
alter table forms drop constraint if exists forms_form_kind_check;
alter table forms add constraint forms_form_kind_check
    check (form_kind in ('fillable_pdf', 'flat_pdf', 'web_application', 'unknown'));
alter table forms add column if not exists field_count integer;
alter table forms add column if not exists audited_at timestamptz;

-- Which PDF field takes which profile value. A field whose profile_field is
-- null is known and deliberately left for the person (signatures, SSNs).
create table if not exists form_field_map (
    form_id       bigint not null references forms(form_id) on delete cascade,
    pdf_field     text   not null,
    profile_field text,
    transform     text,
    primary key (form_id, pdf_field)
);

-- ---------------------------------------------------------------------------
-- How each program receives an application
-- ---------------------------------------------------------------------------
-- The delivery ladder, best first: direct (an API to the program), referral
-- (a partner inbox), form (fillable PDF we can fill), link (the program's own
-- online application), packet (a PDF of everything we know plus the
-- documents to bring). direct and referral are reserved for a later phase.
create table if not exists program_delivery (
    program_id text primary key references programs(program_id) on delete cascade,
    route      text not null default 'packet'
               check (route in ('direct', 'referral', 'form', 'link', 'packet')),
    form_id    bigint references forms(form_id) on delete set null,
    connection jsonb
);

-- ---------------------------------------------------------------------------
-- Applications and the actions taken on them
-- ---------------------------------------------------------------------------
create table if not exists applications (
    id                 uuid primary key default gen_random_uuid(),
    user_id            uuid not null references auth.users(id) on delete cascade,
    program_id         text not null references programs(program_id) on delete cascade,
    route              text not null
                       check (route in ('direct', 'referral', 'form', 'link', 'packet')),
    status             text not null default 'draft'
                       check (status in ('draft', 'approved', 'delivered')),
    preview            jsonb not null,
    preview_hash       text not null,
    approved_hash      text,
    approved_recipient text,
    approved_at        timestamptz,
    file_path          text,
    created_at         timestamptz not null default now(),
    -- An approval is always of one exact preview.
    constraint applications_approval_complete check (
        status = 'draft' or (approved_hash is not null and approved_at is not null)
    )
);
create index if not exists idx_applications_user on applications (user_id, created_at desc);

create table if not exists application_actions (
    id                  uuid primary key default gen_random_uuid(),
    application_id      uuid not null references applications(id) on delete cascade,
    action              text not null check (action in ('approve', 'download', 'email', 'save')),
    idempotency_key     text not null check (length(idempotency_key) between 8 and 200),
    status              text not null default 'pending' check (status in ('pending', 'done', 'failed')),
    recipient           text,
    provider_message_id text,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now(),
    unique (application_id, action, idempotency_key)
);

-- ---------------------------------------------------------------------------
-- Consent and chat
-- ---------------------------------------------------------------------------
create table if not exists profile_consent (
    user_id             uuid primary key references auth.users(id) on delete cascade,
    screening_and_forms boolean not null,
    consented_at        timestamptz not null default now()
);

-- Already redacted when written: only the assistant function inserts here.
create table if not exists assistant_messages (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references auth.users(id) on delete cascade,
    role       text not null check (role in ('user', 'assistant')),
    content    text not null check (length(content) <= 20000),
    created_at timestamptz not null default now()
);
create index if not exists idx_assistant_messages_user on assistant_messages (user_id, created_at);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table form_field_map      enable row level security;
alter table program_delivery    enable row level security;
alter table applications        enable row level security;
alter table application_actions enable row level security;
alter table profile_consent     enable row level security;
alter table assistant_messages  enable row level security;

drop policy if exists "Public read access" on form_field_map;
drop policy if exists "Public read access" on program_delivery;
create policy "Public read access" on form_field_map   for select using (true);
create policy "Public read access" on program_delivery for select using (true);

drop policy if exists "Own applications read" on applications;
create policy "Own applications read" on applications
    for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Own application actions read" on application_actions;
create policy "Own application actions read" on application_actions
    for select to authenticated using (
        exists (select 1 from applications a
                where a.id = application_id and a.user_id = auth.uid())
    );

drop policy if exists "Own consent read"   on profile_consent;
drop policy if exists "Own consent insert" on profile_consent;
drop policy if exists "Own consent update" on profile_consent;
drop policy if exists "Own consent delete" on profile_consent;
create policy "Own consent read"   on profile_consent for select to authenticated using (auth.uid() = user_id);
create policy "Own consent insert" on profile_consent for insert to authenticated with check (auth.uid() = user_id);
create policy "Own consent update" on profile_consent for update to authenticated
    using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Own consent delete" on profile_consent for delete to authenticated using (auth.uid() = user_id);

drop policy if exists "Own messages read"   on assistant_messages;
drop policy if exists "Own messages delete" on assistant_messages;
create policy "Own messages read"   on assistant_messages for select to authenticated using (auth.uid() = user_id);
create policy "Own messages delete" on assistant_messages for delete to authenticated using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Private bucket for filled forms and packets
-- ---------------------------------------------------------------------------
-- Objects live at <user_id>/<application_id>.pdf. A person can read only
-- their own folder; only the intake function (service role) writes.
insert into storage.buckets (id, name, public)
values ('applications', 'applications', false)
on conflict (id) do update set public = false;

drop policy if exists "Own application files read" on storage.objects;
create policy "Own application files read" on storage.objects
    for select to authenticated using (
        bucket_id = 'applications'
        and (storage.foldername(name))[1] = auth.uid()::text
    );

commit;
