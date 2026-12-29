-- DayBloom Supabase setup
-- Run this in Supabase Dashboard → SQL Editor → New query → Run.
create table if not exists public.daily_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  record_date date not null,
  tasks jsonb not null default '[]'::jsonb,
  habits jsonb not null default '[]'::jsonb,
  habit_checks jsonb not null default '{}'::jsonb,
  schedule jsonb not null default '{}'::jsonb,
  journal text not null default '',
  updated_at timestamptz not null default now(),
  unique(user_id, record_date)
);
alter table public.daily_records enable row level security;
drop policy if exists "Users can read their own daily records" on public.daily_records;
create policy "Users can read their own daily records"
  on public.daily_records for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "Users can insert their own daily records" on public.daily_records;
create policy "Users can insert their own daily records"
  on public.daily_records for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists "Users can update their own daily records" on public.daily_records;
create policy "Users can update their own daily records"
  on public.daily_records for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "Users can delete their own daily records" on public.daily_records;
create policy "Users can delete their own daily records"
  on public.daily_records for delete to authenticated
  using (auth.uid() = user_id);
grant select, insert, update, delete on public.daily_records to authenticated;
