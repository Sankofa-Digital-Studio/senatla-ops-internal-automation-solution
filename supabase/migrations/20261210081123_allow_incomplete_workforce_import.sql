-- Retain source-backed workforce records while the office administrator completes missing details.
alter table public.employees
  alter column start_date drop not null,
  alter column id_number drop not null;

alter table public.employees
  add constraint employees_identity_present check (
    nullif(btrim(id_number), '') is not null
    or nullif(btrim(company_number), '') is not null
  ) not valid;
