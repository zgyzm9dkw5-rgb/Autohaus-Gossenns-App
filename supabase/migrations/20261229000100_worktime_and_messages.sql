-- Additive migration: preserves all existing Autohaus Gossenns data.
-- Run manually in Supabase SQL Editor after reviewing. This file is not auto-applied.

create table if not exists public.work_sessions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  employee_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  constraint work_sessions_valid_range check (ended_at is null or ended_at >= started_at)
);

create index if not exists work_sessions_company_started_idx
  on public.work_sessions(company_id, started_at desc);
create index if not exists work_sessions_employee_started_idx
  on public.work_sessions(employee_id, started_at desc);
create unique index if not exists work_sessions_one_open_per_employee_idx
  on public.work_sessions(employee_id) where ended_at is null;

alter table public.work_sessions enable row level security;

grant select, insert on public.work_sessions to authenticated;
revoke update on public.work_sessions from authenticated;
grant update (ended_at) on public.work_sessions to authenticated;

drop policy if exists work_sessions_read_own_or_admin on public.work_sessions;
create policy work_sessions_read_own_or_admin
on public.work_sessions for select to authenticated
using (
  employee_id = (select auth.uid())
  or public.is_company_admin(company_id)
);

drop policy if exists work_sessions_insert_own on public.work_sessions;
create policy work_sessions_insert_own
on public.work_sessions for insert to authenticated
with check (
  employee_id = (select auth.uid())
  and ended_at is null
  and exists (select 1 from public.profiles p where p.user_id = (select auth.uid()) and p.company_id = work_sessions.company_id and p.active = true)
);

drop policy if exists work_sessions_end_own on public.work_sessions;
create policy work_sessions_end_own
on public.work_sessions for update to authenticated
using (employee_id = (select auth.uid()) and ended_at is null)
with check (
  employee_id = (select auth.uid())
  and public.is_active_company_employee(company_id, employee_id)
);

create table if not exists public.company_messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null,
  title text not null check (char_length(title) between 1 and 160),
  body text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);

create index if not exists company_messages_company_created_idx
  on public.company_messages(company_id, created_at desc);

alter table public.company_messages enable row level security;

grant select, insert, delete on public.company_messages to authenticated;

drop policy if exists company_messages_read_active_company on public.company_messages;
create policy company_messages_read_active_company
on public.company_messages for select to authenticated
using (public.is_active_company_employee(company_id, (select auth.uid())));

drop policy if exists company_messages_admin_insert on public.company_messages;
create policy company_messages_admin_insert
on public.company_messages for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and public.is_company_admin(company_id)
  and exists (select 1 from public.profiles p where p.user_id = (select auth.uid()) and p.company_id = company_messages.company_id and p.active = true)
);

drop policy if exists company_messages_admin_delete on public.company_messages;
create policy company_messages_admin_delete
on public.company_messages for delete to authenticated
using (public.is_company_admin(company_id));
