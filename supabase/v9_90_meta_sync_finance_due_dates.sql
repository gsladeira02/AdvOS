begin;
alter table public.message_templates
  add column if not exists meta_sync_status text,
  add column if not exists meta_sync_ready boolean not null default true;
-- Keep the user-controlled active flag separate from Meta approval/readiness.
-- Existing rows remain available until the first successful full catalog sync.
create or replace function public.advos_normalize_installment_due_status()
returns trigger language plpgsql security invoker
set search_path=public,pg_catalog as $$
declare today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if new.status in ('pendente','atrasado') and new.due_date is not null then
    new.status := case when new.due_date < today then 'atrasado' else 'pendente' end;
  end if;
  return new;
end;
$$;
revoke all on function public.advos_normalize_installment_due_status() from public,anon,authenticated;
grant execute on function public.advos_normalize_installment_due_status() to service_role;
drop trigger if exists trg_advos_normalize_installment_due_status on public.financial_installments;
create trigger trg_advos_normalize_installment_due_status before insert or update of status,due_date
on public.financial_installments for each row execute function public.advos_normalize_installment_due_status();
create or replace function public.advos_mark_overdue_installments()
returns integer language plpgsql security invoker
set search_path=public,pg_catalog as $$
declare changed_count integer;
begin
  update public.financial_installments
  set status=case when due_date<(now() at time zone 'America/Sao_Paulo')::date then 'atrasado' else 'pendente' end,
      updated_at=now()
  where due_date is not null and (
    (status='pendente' and due_date<(now() at time zone 'America/Sao_Paulo')::date) or
    (status='atrasado' and due_date>=(now() at time zone 'America/Sao_Paulo')::date)
  );
  get diagnostics changed_count=row_count;
  return changed_count;
end;
$$;
revoke execute on function public.advos_mark_overdue_installments() from public,anon,authenticated;
grant execute on function public.advos_mark_overdue_installments() to service_role;
notify pgrst,'reload schema';
commit;
