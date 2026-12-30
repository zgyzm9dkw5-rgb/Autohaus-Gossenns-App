-- REVIEW / STAGING ONLY. Do not execute against production without explicit rollout approval.
-- Applies to the existing public schema plus employee_access_codes from 20261230105715.
-- Keep company scoping enforced by the existing permissive policies; these restrictive
-- policies only add activation / active account / managed-session requirements.
begin;
create schema if not exists personalpilot_private;
revoke all on schema personalpilot_private from public, anon, authenticated;
grant usage on schema personalpilot_private to authenticated;

create or replace function personalpilot_private.actor_ready()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join auth.users u on u.id = p.user_id
    where p.user_id = (select auth.uid())
      and p.active is true
      and (
        -- Preserve existing email-based and administrator accounts; they were
        -- not created by the personal-number code flow.
        p.role = 'admin' or not coalesce(u.raw_app_meta_data ? 'gossenns_org', false)
        or (
          p.role = 'employee'
          and u.raw_app_meta_data ->> 'gossenns_org' = p.company_id::text
          and exists (
            select 1 from public.employee_access_codes c
            where c.employee_id = p.user_id and c.company_id = p.company_id
              and c.employee_number = p.employee_number and c.activated_at is not null
          )
          -- Admin password updates revoke GoTrue refresh sessions. Require a
          -- current server session for managed users so any still-valid
          -- stateless access JWT cannot read business data after reset.
          and exists (
            select 1 from auth.sessions s
            where s.user_id = p.user_id
              and s.id::text = (select auth.jwt()) ->> 'session_id'
          )
        )
      )
  );
$$;
revoke all on function personalpilot_private.actor_ready() from public, anon, authenticated;
grant execute on function personalpilot_private.actor_ready() to authenticated;

-- Every business table must retain its existing permissive policies and RLS.
do $$
declare t text;
begin
  foreach t in array array['companies','company_messages','leave_balances','leave_requests','payroll_documents','push_subscriptions','work_sessions'] loop
    execute format('drop policy if exists personalpilot_ready_gate on public.%I',t);
    execute format('create policy personalpilot_ready_gate on public.%I as restrictive for all to authenticated using ((select personalpilot_private.actor_ready())) with check ((select personalpilot_private.actor_ready()))',t);
  end loop;
end
$$;

-- A pending managed employee can read their own profile to render the code
-- screen, but cannot read other profiles or mutate anything.
drop policy if exists personalpilot_ready_profile_read on public.profiles;
create policy personalpilot_ready_profile_read on public.profiles
as restrictive for select to authenticated
using (user_id=(select auth.uid()) or (select personalpilot_private.actor_ready()));

drop policy if exists personalpilot_ready_profile_insert on public.profiles;
create policy personalpilot_ready_profile_insert on public.profiles
as restrictive for insert to authenticated
with check ((select personalpilot_private.actor_ready()));

drop policy if exists personalpilot_ready_profile_update on public.profiles;
create policy personalpilot_ready_profile_update on public.profiles
as restrictive for update to authenticated
using ((select personalpilot_private.actor_ready()))
with check ((select personalpilot_private.actor_ready()));

drop policy if exists personalpilot_ready_profile_delete on public.profiles;
create policy personalpilot_ready_profile_delete on public.profiles
as restrictive for delete to authenticated
using ((select personalpilot_private.actor_ready()));

-- Restrict only this app's payroll bucket, leaving any other buckets alone.
drop policy if exists personalpilot_ready_payroll_storage on storage.objects;
create policy personalpilot_ready_payroll_storage on storage.objects
as restrictive for all to authenticated
using (bucket_id <> 'payroll-pdfs' or (select personalpilot_private.actor_ready()))
with check (bucket_id <> 'payroll-pdfs' or (select personalpilot_private.actor_ready()));
commit;
