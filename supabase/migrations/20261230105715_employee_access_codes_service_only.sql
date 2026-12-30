create table if not exists public.employee_access_codes (
  employee_id uuid primary key references public.profiles(user_id) on delete cascade,
  company_id uuid not null references public.companies(id),
  employee_number text not null unique check (employee_number ~ '^[A-Z0-9][A-Z0-9-]{0,31}$'),
  issued_by uuid not null,
  code_digest text unique check (length(code_digest)=64),
  expires_at timestamptz not null,
  claimed_at timestamptz,
  activated_at timestamptz,
  issued_at timestamptz not null default now()
);
alter table public.employee_access_codes enable row level security;
revoke all on public.employee_access_codes from public, anon, authenticated;
grant select,insert,update,delete on public.employee_access_codes to service_role;
