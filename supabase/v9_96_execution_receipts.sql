-- A dedicated, auditable receipt ledger. Never changes the payment installments.
create unique index if not exists uq_execution_records_id_firm
  on public.execution_records(id,law_firm_id);
create table if not exists public.execution_receipts (
  id uuid primary key,
  law_firm_id uuid not null,
  execution_record_id uuid not null,
  amount_cents bigint not null check(amount_cents between 1 and 100000000000),
  receipt_date date not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint execution_receipts_record_firm_fk
    foreign key (execution_record_id,law_firm_id)
    references public.execution_records(id,law_firm_id) on delete restrict
);
create index if not exists idx_execution_receipts_record
  on public.execution_receipts(law_firm_id,execution_record_id,receipt_date desc);
alter table public.execution_receipts enable row level security;
revoke all on table public.execution_receipts from public,anon,authenticated;
grant select,insert,update on table public.execution_receipts to service_role;

-- Stable request UUID makes an uncertain network retry idempotent. Scope the
-- receipt to an existing execution in the same firm, and block future dates.
create or replace function public.advos_record_execution_receipt(
  p_firm uuid,p_record uuid,p_user uuid,p_receipt_id uuid,p_amount bigint,p_date date
)
returns table(id uuid,execution_record_id uuid,amount_cents bigint,receipt_date date,created_at timestamptz)
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare r public.execution_receipts%rowtype;
begin
  if p_firm is null or p_record is null or p_user is null or p_receipt_id is null or
     p_amount is null or p_amount not between 1 and 100000000000 or p_date is null or
     p_date < date '1900-01-01' or p_date > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'Invalid receipt' using errcode='22023';
  end if;
  perform 1 from public.execution_records e where e.id=p_record and e.law_firm_id=p_firm for update;
  if not found then raise exception 'Execution not found' using errcode='P0002'; end if;
  insert into public.execution_receipts(id,law_firm_id,execution_record_id,amount_cents,receipt_date,created_by)
    values(p_receipt_id,p_firm,p_record,p_amount,p_date,p_user)
    on conflict on constraint execution_receipts_pkey do nothing;
  select * into r from public.execution_receipts e where e.id=p_receipt_id and e.law_firm_id=p_firm;
  if not found or r.execution_record_id<>p_record or r.amount_cents<>p_amount or r.receipt_date<>p_date or r.created_by<>p_user then
    raise exception 'Receipt identifier conflict' using errcode='22023';
  end if;
  return query select r.id,r.execution_record_id,r.amount_cents,r.receipt_date,r.created_at;
end $$;
revoke execute on function public.advos_record_execution_receipt(uuid,uuid,uuid,uuid,bigint,date) from public,anon,authenticated;
grant execute on function public.advos_record_execution_receipt(uuid,uuid,uuid,uuid,bigint,date) to service_role;

-- Preserve receipt records when duplicate-client cleanup merges two histories.
create or replace function public.advos_relink_execution_records(p_firm uuid,p_from uuid,p_to uuid)
returns void language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  d public.execution_records%rowtype;
  k public.execution_records%rowtype;
  target_name text;
  use_duplicate boolean;
begin
  if p_from=p_to then return; end if;
  select name into target_name from public.clients where id=p_to and law_firm_id=p_firm;
  if not found then return; end if;
  select * into d from public.execution_records where client_id=p_from and law_firm_id=p_firm for update;
  if not found then return; end if;
  select * into k from public.execution_records where client_id=p_to and law_firm_id=p_firm for update;
  if not found then
    update public.execution_records set client_id=p_to,client_name=target_name,updated_at=now() where id=d.id and law_firm_id=p_firm;
    return;
  end if;
  use_duplicate := d.last_generated_at is not null and (k.last_generated_at is null or d.last_generated_at>k.last_generated_at);
  insert into public.asaas_dedupe_archive(source_table,source_id,law_firm_id,preserved_record_id,reason,record_snapshot)
    values ('execution_records',d.id,p_firm,k.id,'historico_execucao_cliente_mesclado',to_jsonb(d))
    on conflict (source_table,source_id) do nothing;
  update public.execution_records set
    client_name=target_name,registered_at=least(k.registered_at,d.registered_at),
    last_generated_at=greatest(k.last_generated_at,d.last_generated_at),
    generation_count=k.generation_count+d.generation_count,
    comarca=case when use_duplicate then coalesce(d.comarca,k.comarca) else coalesce(k.comarca,d.comarca) end,
    last_total_cents=case when use_duplicate then d.last_total_cents else k.last_total_cents end,
    last_installment_count=case when use_duplicate then d.last_installment_count else k.last_installment_count end,
    protocolled_at=greatest(k.protocolled_at,d.protocolled_at),updated_at=now()
    where id=k.id and law_firm_id=p_firm;
  update public.execution_receipts set execution_record_id=k.id
    where execution_record_id=d.id and law_firm_id=p_firm;
  delete from public.execution_records where id=d.id and law_firm_id=p_firm;
end $$;
revoke execute on function public.advos_relink_execution_records(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.advos_relink_execution_records(uuid,uuid,uuid) to service_role;
