-- PROPOSAL ONLY: apply first to a separate test backend; never run on production without approval.
-- Target schema observed in PersonalPilot dggeiqwyspkqennbsxdq on 2026-12-30.
-- Additive year-specific vacation allowance, audit, and compatible server-owned review trigger.
begin;

create schema if not exists personalpilot_leave_private;
revoke all on schema personalpilot_leave_private from public, anon, authenticated;
grant usage on schema personalpilot_leave_private to authenticated;

create table if not exists personalpilot_leave_private.balance_audit (
  id bigint generated always as identity primary key,
  actor_id uuid not null,
  company_id uuid not null,
  employee_id uuid not null,
  entitlement_year integer not null,
  old_entitlement numeric(5,2) not null,
  old_carryover numeric(5,2) not null,
  new_entitlement numeric(5,2) not null,
  new_carryover numeric(5,2) not null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table personalpilot_leave_private.balance_audit enable row level security;
revoke all on personalpilot_leave_private.balance_audit from public, anon, authenticated;

create or replace function personalpilot_leave_private.set_balance(
  p_employee_id uuid, p_year integer, p_entitlement numeric, p_carryover numeric
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_company uuid;
  v_target_company uuid;
  v_target_default numeric;
  v_old_entitlement numeric;
  v_old_carryover numeric;
  v_old_company uuid;
  v_id uuid;
begin
  if v_actor is null then raise exception 'Anmeldung erforderlich.' using errcode='42501'; end if;
  select p.company_id into v_company from public.profiles p
    where p.user_id=v_actor and p.role='admin' and p.active=true;
  if not found then raise exception 'Nur aktive Administratoren dürfen Urlaubskonten ändern.' using errcode='42501'; end if;
  if p_employee_id is null or p_year is null or p_year not between 1900 and 2200
    or p_entitlement is null or p_entitlement not between 0 and 60 or p_entitlement*2<>trunc(p_entitlement*2)
    or p_carryover is null or p_carryover not between 0 and 365 or p_carryover*2<>trunc(p_carryover*2)
  then raise exception 'Ungültiges Urlaubskonto: Jahr, Anspruch oder Resturlaub überprüfen (halbe Tage).' using errcode='22023'; end if;

  -- Lock the target profile to serialize changes for that employee. Company is not client-supplied.
  select p.company_id,p.annual_leave_days into v_target_company,v_target_default
    from public.profiles p where p.user_id=p_employee_id and p.company_id=v_company and p.active=true
    for update;
  if not found then raise exception 'Mitarbeiter nicht verfügbar.' using errcode='42501'; end if;
  select b.company_id,b.entitlement,b.carryover into v_old_company,v_old_entitlement,v_old_carryover
    from public.leave_balances b where b.employee_id=p_employee_id and b.year=p_year;
  if found then
    if v_old_company <> v_company then raise exception 'Inkonsistentes Urlaubskonto; Administrator kontaktieren.' using errcode='42501'; end if;
  else
    v_old_entitlement:=v_target_default;
    v_old_carryover:=0;
  end if;

  insert into public.leave_balances as b(company_id,employee_id,year,entitlement,carryover)
    values(v_company,p_employee_id,p_year,p_entitlement,p_carryover)
    on conflict(employee_id,year) do update set entitlement=excluded.entitlement,carryover=excluded.carryover
    where b.company_id=excluded.company_id returning b.id into v_id;
  if v_id is null then raise exception 'Urlaubskonto konnte nicht gesichert werden.' using errcode='42501'; end if;

  insert into personalpilot_leave_private.balance_audit(actor_id,company_id,employee_id,entitlement_year,old_entitlement,old_carryover,new_entitlement,new_carryover)
    values(v_actor,v_company,p_employee_id,p_year,v_old_entitlement,v_old_carryover,p_entitlement,p_carryover);
  return jsonb_build_object('id',v_id,'employee_id',p_employee_id,'year',p_year,'entitlement',p_entitlement,'carryover',p_carryover);
end;
$$;
revoke all on function personalpilot_leave_private.set_balance(uuid,integer,numeric,numeric) from public, anon, authenticated;
grant execute on function personalpilot_leave_private.set_balance(uuid,integer,numeric,numeric) to authenticated;

-- Public RPC wrapper is SECURITY INVOKER; the definer stays outside exposed public schema.
create or replace function public.set_leave_balance(
  p_employee_id uuid, p_year integer, p_entitlement numeric, p_carryover numeric
) returns jsonb
language sql security invoker set search_path = ''
as $$ select personalpilot_leave_private.set_balance(p_employee_id,p_year,p_entitlement,p_carryover); $$;
revoke all on function public.set_leave_balance(uuid,integer,numeric,numeric) from public, anon, authenticated;
grant execute on function public.set_leave_balance(uuid,integer,numeric,numeric) to authenticated;

-- Server-owned approval, compatible with the current app's direct pending-only UPDATE.
create or replace function personalpilot_leave_private.guard_review()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_target_active boolean;
begin
  if v_actor is null or not exists (
    select 1 from public.profiles p where p.user_id=v_actor and p.company_id=old.company_id and p.role='admin' and p.active=true
  ) then raise exception 'Nur aktive Administratoren dieses Betriebs dürfen Anträge bearbeiten.' using errcode='42501'; end if;
  if old.status<>'pending' or new.status not in ('approved','rejected') then
    raise exception 'Nur offene Anträge können genehmigt oder abgelehnt werden.' using errcode='22023';
  end if;
  if new.id is distinct from old.id or new.company_id is distinct from old.company_id
    or new.employee_id is distinct from old.employee_id or new.start_date is distinct from old.start_date
    or new.end_date is distinct from old.end_date or new.days is distinct from old.days
    or new.reason is distinct from old.reason or new.created_at is distinct from old.created_at
  then raise exception 'Antragsdaten dürfen beim Bearbeiten nicht verändert werden.' using errcode='22023'; end if;
  select p.active into v_target_active from public.profiles p
    where p.user_id=old.employee_id and p.company_id=old.company_id;
  if not found or (new.status='approved' and not v_target_active) then
    raise exception 'Mitarbeiter nicht verfügbar.' using errcode='42501';
  end if;
  new.reviewed_by:=v_actor;
  new.reviewed_at:=clock_timestamp();
  return new;
end;
$$;
revoke all on function personalpilot_leave_private.guard_review() from public, anon, authenticated;
drop trigger if exists personalpilot_leave_review_guard on public.leave_requests;
create trigger personalpilot_leave_review_guard before update on public.leave_requests
  for each row execute function personalpilot_leave_private.guard_review();

commit;
