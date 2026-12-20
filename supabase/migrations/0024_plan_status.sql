-- Plan statuses (overhaul phase 3). A saved item is a thing in the person's
-- housing plan; this adds what they have done about it: one of the nine
-- statuses from the brief, who they contacted and when to follow up. The note
-- column already exists (0016). Own-row RLS on saved_opportunities already
-- covers update, so no policy changes. Nothing references programs.
--
-- Idempotent, like every migration here.

begin;

alter table saved_opportunities
    add column if not exists status       text,
    add column if not exists contact      text,
    add column if not exists follow_up_on date,
    add column if not exists updated_at   timestamptz not null default now();

alter table saved_opportunities drop constraint if exists saved_status_check;
alter table saved_opportunities add constraint saved_status_check check (
    status is null or status in ('saved', 'not_started', 'preparing', 'contacted',
        'submitted', 'waitlist', 'follow_up', 'approved', 'not_approved'));

alter table saved_opportunities drop constraint if exists saved_contact_length;
alter table saved_opportunities add constraint saved_contact_length check (coalesce(length(contact), 0) <= 200);

commit;
