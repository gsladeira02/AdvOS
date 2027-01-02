begin;
-- Same Gregorian calendar as src/lib/financeSchedule.ts (Brazilian national
-- holidays and banking holidays; Dec 31 is a working day for office status transitions).
create or replace function public.advos_finance_business_day(day_date date)
returns boolean language plpgsql immutable strict security invoker
set search_path=pg_catalog,public as $$
declare
  y integer := extract(year from day_date)::integer;
  a integer := y%19;
  b integer := y/100;
  c integer := y%100;
  d integer := b/4;
  e integer := b%4;
  f integer := (b+8)/25;
  g integer := (b-f+1)/3;
  h integer := (19*a+b-d-g+15)%30;
  i integer := c/4;
  k integer := c%4;
  l integer := (32+2*e+2*i-h-k)%7;
  m integer := (a+11*h+22*l)/451;
  n integer := h+l-7*m+114;
  easter date := make_date(y,n/31,n%31+1);
begin
  if extract(isodow from day_date) in (6,7) then return false; end if;
  if to_char(day_date,'MM-DD') in ('01-01','04-21','05-01','09-07','10-12','11-02','11-15','12-25')
    or (y>=2024 and to_char(day_date,'MM-DD')='11-20')
    or day_date in (easter-48,easter-47,easter-2,easter+60) then return false; end if;
  return true;
end;
$$;

create or replace function public.advos_finance_last_business_day(reference_date date)
returns date language plpgsql immutable strict security invoker
set search_path=pg_catalog,public as $$
declare cutoff date:=reference_date;
begin
  while not public.advos_finance_business_day(cutoff) loop
    cutoff:=cutoff-1;
  end loop;
  return cutoff;
end;
$$;

revoke all on function public.advos_finance_business_day(date),public.advos_finance_last_business_day(date) from public,anon,authenticated;
grant execute on function public.advos_finance_business_day(date),public.advos_finance_last_business_day(date) to service_role;

create or replace function public.advos_normalize_installment_due_status()
returns trigger language plpgsql security invoker
set search_path=public,pg_catalog as $$
declare cutoff date:=public.advos_finance_last_business_day((now() at time zone 'America/Sao_Paulo')::date);
begin
  if new.status in ('pendente','atrasado') and new.due_date is not null then
    new.status:=case when new.due_date<cutoff then 'atrasado' else 'pendente' end;
  end if;
  return new;
end;
$$;
revoke all on function public.advos_normalize_installment_due_status() from public,anon,authenticated;
grant execute on function public.advos_normalize_installment_due_status() to service_role;

create or replace function public.advos_mark_overdue_installments()
returns integer language plpgsql security invoker
set search_path=public,pg_catalog as $$
declare
  cutoff date:=public.advos_finance_last_business_day((now() at time zone 'America/Sao_Paulo')::date);
  changed_count integer;
begin
  update public.financial_installments
  set status=case when due_date<cutoff then 'atrasado' else 'pendente' end,
      updated_at=now()
  where due_date is not null and (
    (status='pendente' and due_date<cutoff) or
    (status='atrasado' and due_date>=cutoff)
  );
  get diagnostics changed_count=row_count;
  return changed_count;
end;
$$;
revoke all on function public.advos_mark_overdue_installments() from public,anon,authenticated;
grant execute on function public.advos_mark_overdue_installments() to service_role;

-- Abort the entire migration if the calendar does not satisfy the known break.
do $$
begin
  if public.advos_finance_last_business_day(date '2027-01-03')<>date '2026-12-31'
    or public.advos_finance_last_business_day(date '2027-01-04')<>date '2027-01-04'
    or public.advos_finance_business_day(date '2027-02-08')
    or public.advos_finance_business_day(date '2027-02-09')
    or not public.advos_finance_business_day(date '2027-02-10')
    or public.advos_finance_business_day(date '2027-03-26')
    or public.advos_finance_business_day(date '2027-05-27')
    or public.advos_finance_business_day(date '2026-11-20') then
    raise exception 'ADV-OS business-day calendar test failed';
  end if;
end;
$$;
-- Repair incorrect open statuses immediately; never update paid/cancelled installments.
select public.advos_mark_overdue_installments();
notify pgrst,'reload schema';
commit;
