-- PROPOSAL ONLY: independent test/staging first; no live deployment authority.
-- Do not update storage.buckets/objects data via SQL. Configure MIME/size through Storage API separately.
begin;
create schema if not exists personalpilot_payroll_private;
revoke all on schema personalpilot_payroll_private from public, anon, authenticated;

create or replace function personalpilot_payroll_private.guard_payroll_metadata()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null or not exists(
    select 1 from public.profiles p where p.user_id=v_actor and p.company_id=new.company_id and p.role='admin' and p.active=true
  ) then raise exception 'Nur aktive Administratoren dieses Betriebs dürfen Abrechnungen veröffentlichen.' using errcode='42501'; end if;
  if not exists(
    select 1 from public.profiles p where p.user_id=new.employee_id and p.company_id=new.company_id and p.active=true
  ) then raise exception 'Mitarbeiter nicht verfügbar.' using errcode='42501'; end if;

  if new.payroll_year not between 1900 and 2200 or new.payroll_month not between 1 and 12
    or lower(new.file_name) not like '%.pdf'
    or array_length(string_to_array(new.storage_path,'/'),1) is distinct from 3
    or split_part(new.storage_path,'/',1) is distinct from new.company_id::text
    or split_part(new.storage_path,'/',2) is distinct from new.employee_id::text
    or lower(split_part(new.storage_path,'/',3)) not like '%.pdf'
  then raise exception 'Abrechnungsdatei, Zeitraum oder Speicherpfad sind ungültig.' using errcode='22023'; end if;

  if tg_op='INSERT' then
    if new.uploaded_by is distinct from v_actor then raise exception 'Ungültiger Absender der Abrechnung.' using errcode='42501'; end if;
    new.created_at:=clock_timestamp();
  elsif new.id is distinct from old.id or new.company_id is distinct from old.company_id
    or new.employee_id is distinct from old.employee_id or new.storage_path is distinct from old.storage_path
    or new.uploaded_by is distinct from old.uploaded_by or new.created_at is distinct from old.created_at
  then raise exception 'Zuordnung, Speicherpfad und Absender einer Abrechnung sind unveränderlich.' using errcode='22023';
  end if;

  -- Verify existence using read-only storage metadata. Upload happens first, as in the current frontend.
  if not exists(select 1 from storage.objects o where o.bucket_id='payroll-pdfs' and o.name=new.storage_path)
  then raise exception 'Die hochgeladene PDF wurde nicht gefunden.' using errcode='22023'; end if;
  return new;
end;
$$;
revoke all on function personalpilot_payroll_private.guard_payroll_metadata() from public, anon, authenticated;
drop trigger if exists personalpilot_payroll_metadata_guard on public.payroll_documents;
create trigger personalpilot_payroll_metadata_guard before insert or update on public.payroll_documents
  for each row execute function personalpilot_payroll_private.guard_payroll_metadata();

-- Extra RESTRICTIVE policies AND existing role/tenant/OTP policies; do not replace them.
-- For legacy bad metadata, deny read pending reviewed remediation; do not delete or rewrite records.
drop policy if exists personalpilot_payroll_metadata_scope on public.payroll_documents;
create policy personalpilot_payroll_metadata_scope on public.payroll_documents as restrictive for select to authenticated
using (
  array_length(string_to_array(storage_path,'/'),1)=3
  and split_part(storage_path,'/',1)=company_id::text
  and split_part(storage_path,'/',2)=employee_id::text
  and lower(split_part(storage_path,'/',3)) like '%.pdf'
  and lower(file_name) like '%.pdf'
  and exists(select 1 from public.profiles p where p.user_id=payroll_documents.employee_id and p.company_id=payroll_documents.company_id)
  and (public.is_company_admin(company_id) or (
    employee_id=(select auth.uid()) and exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.company_id=payroll_documents.company_id and p.active=true)
  ))
);

-- Enforce exact company/employee/file path for payroll bucket. Other buckets retain their own policies.
drop policy if exists personalpilot_payroll_object_insert_scope on storage.objects;
create policy personalpilot_payroll_object_insert_scope on storage.objects as restrictive for insert to authenticated
with check (
  bucket_id<>'payroll-pdfs' or (
    array_length(string_to_array(name,'/'),1)=3 and lower(split_part(name,'/',3)) like '%.pdf'
    and exists(select 1 from public.profiles p where p.company_id::text=split_part(objects.name,'/',1) and p.user_id::text=split_part(objects.name,'/',2) and p.active=true and public.is_company_admin(p.company_id))
  )
);

-- Admins may inspect/clean up an unlinked, well-scoped upload, including historical inactive staff.
-- Employees may read only their active own path after the matching metadata row publishes it.
drop policy if exists personalpilot_payroll_object_read_scope on storage.objects;
create policy personalpilot_payroll_object_read_scope on storage.objects as restrictive for select to authenticated
using (
  bucket_id<>'payroll-pdfs' or (
    array_length(string_to_array(name,'/'),1)=3 and lower(split_part(name,'/',3)) like '%.pdf'
    and exists(select 1 from public.profiles p where p.company_id::text=split_part(objects.name,'/',1) and p.user_id::text=split_part(objects.name,'/',2) and (
      public.is_company_admin(p.company_id) or (
        p.user_id=(select auth.uid()) and p.active=true and exists(
          select 1 from public.payroll_documents pd where pd.company_id=p.company_id and pd.employee_id=p.user_id and pd.storage_path=objects.name
        )
      )
    ))
  )
);

commit;
