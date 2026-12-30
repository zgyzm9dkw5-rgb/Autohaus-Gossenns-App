-- PROPOSAL ONLY: test on an independent backend before separate rollout approval.
-- Existing frontend can keep insert({company_id,employee_id}) and update({ended_at: ...}).
begin;
create schema if not exists personalpilot_time_private;
revoke all on schema personalpilot_time_private from public, anon, authenticated;

create or replace function personalpilot_time_private.guard_work_session()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_company uuid;
  v_now timestamptz;
begin
  if v_actor is null then raise exception 'Anmeldung erforderlich.' using errcode='42501'; end if;
  select p.company_id into v_company from public.profiles p where p.user_id=v_actor and p.active=true;
  if not found then raise exception 'Kein aktives Mitarbeiterkonto vorhanden.' using errcode='42501'; end if;
  if new.employee_id is distinct from v_actor or new.company_id is distinct from v_company then
    raise exception 'Arbeitszeit kann nur für das eigene Konto erfasst werden.' using errcode='42501';
  end if;

  if tg_op='INSERT' then
    if new.ended_at is not null then raise exception 'Arbeitszeit muss zuerst gestartet werden.' using errcode='22023'; end if;
    v_now:=clock_timestamp();
    -- Ignore untrusted client-clock values; stamp both fields from the DB server.
    new.started_at:=v_now;
    new.created_at:=v_now;
    return new;
  end if;

  if old.employee_id is distinct from v_actor or old.company_id is distinct from v_company then
    raise exception 'Diese Arbeitszeit gehört nicht zum eigenen Konto.' using errcode='42501';
  end if;
  if old.ended_at is not null or new.ended_at is null then
    raise exception 'Nur eine offene Arbeitszeit kann beendet werden.' using errcode='22023';
  end if;
  if new.id is distinct from old.id or new.company_id is distinct from old.company_id
    or new.employee_id is distinct from old.employee_id or new.started_at is distinct from old.started_at
    or new.created_at is distinct from old.created_at or new.note is distinct from old.note
  then raise exception 'Gespeicherte Arbeitszeitdaten dürfen beim Ausstempeln nicht verändert werden.' using errcode='22023'; end if;
  v_now:=clock_timestamp();
  if v_now < old.started_at then raise exception 'Beginn liegt in der Zukunft. Bitte Administrator kontaktieren.' using errcode='22023'; end if;
  -- The supplied non-null ended_at only signals intent to close; it is not trusted.
  new.ended_at:=v_now;
  return new;
end;
$$;
revoke all on function personalpilot_time_private.guard_work_session() from public, anon, authenticated;
drop trigger if exists personalpilot_work_session_guard on public.work_sessions;
create trigger personalpilot_work_session_guard before insert or update on public.work_sessions
  for each row execute function personalpilot_time_private.guard_work_session();
commit;
