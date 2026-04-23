-- Run in Supabase SQL Editor.
-- Creates meetings table plus row-level security policies for per-user access.

create extension if not exists pgcrypto;

create table if not exists public.meetings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Untitled Meeting',
  transcript jsonb not null default '[]'::jsonb,
  notes jsonb not null default '{}'::jsonb,
  word_count integer not null default 0,
  duration integer,
  status text not null default 'completed',
  created_at timestamptz not null default now()
);

create index if not exists meetings_user_created_idx
  on public.meetings (user_id, created_at desc);

alter table public.meetings enable row level security;

-- Read only own meetings.
drop policy if exists "meetings_select_own" on public.meetings;
create policy "meetings_select_own"
  on public.meetings
  for select
  using (auth.uid() = user_id);

-- Insert own meetings only.
drop policy if exists "meetings_insert_own" on public.meetings;
create policy "meetings_insert_own"
  on public.meetings
  for insert
  with check (auth.uid() = user_id);

-- Update own meetings only.
drop policy if exists "meetings_update_own" on public.meetings;
create policy "meetings_update_own"
  on public.meetings
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Delete own meetings only.
drop policy if exists "meetings_delete_own" on public.meetings;
create policy "meetings_delete_own"
  on public.meetings
  for delete
  using (auth.uid() = user_id);
