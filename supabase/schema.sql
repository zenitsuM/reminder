-- DayBloom database schema.
-- Run this once in Supabase: SQL Editor > New query > paste > Run.
-- It is safe to run again: it uses IF NOT EXISTS and recreates its own policies.

-- Habit definitions belong to the user and persist across every date.
create table if not exists public.habits (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  sort_order  integer not null default 0 check (sort_order >= 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- One row per user per date. Tasks, schedule, habit check-ins, and journal live as JSON
-- so that one save writes the whole day consistently.
create table if not exists public.daily_records (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  record_date   date not null,
  tasks         jsonb not null default '[]'::jsonb,
  schedule      jsonb not null default '[]'::jsonb,
  habit_checks  jsonb not null default '{}'::jsonb,   -- { "<habit id>": true }
  journal       jsonb not null default '{}'::jsonb,
  mood          smallint check (mood between 1 and 5),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint daily_records_user_date_key unique (user_id, record_date),
  constraint daily_records_tasks_array
    check (jsonb_typeof(tasks) = 'array' and jsonb_array_length(tasks) <= 200),
  constraint daily_records_schedule_array
    check (jsonb_typeof(schedule) = 'array' and jsonb_array_length(schedule) <= 100),
  constraint daily_records_checks_object check (jsonb_typeof(habit_checks) = 'object'),
  constraint daily_records_journal_object check (jsonb_typeof(journal) = 'object')
);

create index if not exists habits_user_order_idx on public.habits (user_id, sort_order);

-- Keeps updated_at accurate on every change. The app relies on it for conflict detection.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists habits_set_updated_at on public.habits;
create trigger habits_set_updated_at
  before update on public.habits
  for each row execute function public.set_updated_at();

drop trigger if exists daily_records_set_updated_at on public.daily_records;
create trigger daily_records_set_updated_at
  before update on public.daily_records
  for each row execute function public.set_updated_at();

-- Row Level Security: a user can only read and write rows where user_id is their own id.
alter table public.habits enable row level security;
alter table public.daily_records enable row level security;

revoke all on public.habits from anon;
revoke all on public.daily_records from anon;
grant select, insert, update, delete on public.habits to authenticated;
grant select, insert, update, delete on public.daily_records to authenticated;

drop policy if exists "habits: select own" on public.habits;
drop policy if exists "habits: insert own" on public.habits;
drop policy if exists "habits: update own" on public.habits;
drop policy if exists "habits: delete own" on public.habits;

create policy "habits: select own" on public.habits
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "habits: insert own" on public.habits
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "habits: update own" on public.habits
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "habits: delete own" on public.habits
  for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "daily_records: select own" on public.daily_records;
drop policy if exists "daily_records: insert own" on public.daily_records;
drop policy if exists "daily_records: update own" on public.daily_records;
drop policy if exists "daily_records: delete own" on public.daily_records;

create policy "daily_records: select own" on public.daily_records
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "daily_records: insert own" on public.daily_records
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "daily_records: update own" on public.daily_records
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "daily_records: delete own" on public.daily_records
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Checks: after running, the following should return two rows with rowsecurity = true.
-- select tablename, rowsecurity from pg_tables where schemaname = 'public'
--   and tablename in ('habits', 'daily_records');
