-- Answers a person types on a form's review screen (home address, landlord,
-- utility companies), kept on their profile so the next form fills them in.
-- Keys are ANSWER_FIELDS in supabase/functions/toto-intake/values.ts; the
-- toto-intake function validates them before writing. The person can read and
-- clear them on their profile (the existing own-row policies cover that).
--
-- Separate from the matching columns on purpose: these never affect results
-- and are not counted in profile completion.
--
-- Idempotent, like every migration here.

begin;

alter table profiles add column if not exists form_answers jsonb not null default '{}'::jsonb;

alter table profiles drop constraint if exists profiles_form_answers_shape;
alter table profiles add constraint profiles_form_answers_shape
    check (jsonb_typeof(form_answers) = 'object' and pg_column_size(form_answers) < 8192);

commit;
