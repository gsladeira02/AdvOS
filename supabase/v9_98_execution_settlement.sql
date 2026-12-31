-- On full receipt, consolidate the client's local charges in the same transaction.
-- Keep every original installment and associated contract snapshot in the archive.
alter table public.execution_records add column if not exists settled_at timestamptz;
alter table public.execution_records add column if not exists settlement_installment_id uuid
  references public.financial_installments(id) on delete set null;

create index if not exists idx_execution_archived_external
  on public.asaas_dedupe_archive(law_firm_id,(record_snapshot->>'external_id'))
  where source_table='financial_installments' and reason='quitacao_execucao';
create index if not exists idx_execution_archived_import
  on public.asaas_dedupe_archive(law_firm_id,(record_snapshot->>'import_key'))
  where source_table='financial_installments' and reason='quitacao_execucao';

create or replace function public.advos_is_execution_archived_charge(p_firm uuid,p_external text,p_import text)
returns boolean language sql stable security invoker set search_path=pg_catalog,public as $$
  select exists(select 1 from public.asaas_dedupe_archive a
    where a.law_firm_id=p_firm and a.source_table='financial_installments' and a.reason='quitacao_execucao'
      and a.record_snapshot->>'provider'='asaas'
      and ((nullif(trim(p_external),'') is not null and a.record_snapshot->>'external_id'=p_external)
        or (nullif(trim(p_import),'') is not null and a.record_snapshot->>'import_key'=p_import)));
$$;
revoke execute on function public.advos_is_execution_archived_charge(uuid,text,text) from public,anon,authenticated;
grant execute on function public.advos_is_execution_archived_charge(uuid,text,text) to service_role;

-- The import route skips known archive keys; the trigger also closes the race
-- between an import and simultaneous settlement. No external Asaas action occurs.
create or replace function public.advos_prevent_execution_charge_reimport()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.provider='asaas' and public.advos_is_execution_archived_charge(new.law_firm_id,new.external_id,new.import_key) then
    raise exception 'Charge was settled by execution' using errcode='P0098';
  end if;
  return new;
end $$;
revoke execute on function public.advos_prevent_execution_charge_reimport() from public,anon,authenticated;
drop trigger if exists trg_advos_prevent_execution_charge_reimport on public.financial_installments;
create trigger trg_advos_prevent_execution_charge_reimport
  before insert or update of provider,external_id,import_key on public.financial_installments
  for each row execute function public.advos_prevent_execution_charge_reimport();

create or replace function public.advos_settle_execution_finance(p_firm uuid,p_record uuid)
returns boolean language plpgsql security invoker set search_path=pg_catalog,public as $$
declare
  e public.execution_records%rowtype;
  received numeric;
  last_receipt date;
  paid_id uuid;
  paid_contract uuid;
  is_first boolean;
begin
  select * into e from public.execution_records where id=p_record and law_firm_id=p_firm for update;
  if not found then raise exception 'Execution not found' using errcode='P0002';end if;
  select coalesce(sum(r.amount_cents),0),max(r.receipt_date) into received,last_receipt
    from public.execution_receipts r where r.law_firm_id=p_firm and r.execution_record_id=e.id;
  if e.last_total_cents is null or received<=0 or received<e.last_total_cents then return false;end if;
  if e.client_id is null then raise exception 'Execution has no linked client' using errcode='P0002';end if;
  perform 1 from public.clients where id=e.client_id and law_firm_id=p_firm for update;
  if not found then raise exception 'Execution client not found' using errcode='P0002';end if;
  -- Lock contracts before selecting installments; inserts into these contracts
  -- must wait until the archive/replacement transaction is complete.
  perform 1 from public.financial_contracts where law_firm_id=p_firm and client_id=e.client_id order by id for update;
  is_first:=e.settled_at is null;
  select i.id,i.contract_id into paid_id,paid_contract
    from public.financial_installments i join public.financial_contracts c on c.id=i.contract_id
    where i.law_firm_id=p_firm and c.law_firm_id=p_firm and c.client_id=e.client_id and i.provider='execucao'
    order by (i.id=e.settlement_installment_id) desc nulls last,i.created_at,i.id limit 1 for update of i;
  if not found then
    insert into public.financial_contracts(law_firm_id,client_id,description,total_amount,status)
      values(p_firm,e.client_id,'Recebido por execução',received/100,'quitado') returning id into paid_contract;
    insert into public.financial_installments(law_firm_id,contract_id,amount,due_date,paid_at,status,provider,import_source,raw_payload)
      values(p_firm,paid_contract,received/100,last_receipt,last_receipt,'pago','execucao','execucao',
        jsonb_build_object('execution_record_id',e.id,'description','Recebido por execução')) returning id into paid_id;
  else
    update public.financial_contracts set description='Recebido por execução',total_amount=received/100,status='quitado'
      where id=paid_contract and law_firm_id=p_firm;
    update public.financial_installments set amount=received/100,due_date=last_receipt,paid_at=last_receipt,status='pago',
      raw_payload=jsonb_build_object('execution_record_id',e.id,'description','Recebido por execução'),updated_at=now(),
      late_interest_monthly_pct=null,late_fine_type=null,late_fine_value=null
      where id=paid_id and law_firm_id=p_firm;
  end if;
  -- First full receipt replaces every previous charge (paid or open). Later
  -- receipts update the one consolidation, and do not remove new unrelated debt.
  perform 1 from public.financial_installments i join public.financial_contracts c on c.id=i.contract_id
    where i.law_firm_id=p_firm and c.law_firm_id=p_firm and c.client_id=e.client_id and i.id<>paid_id
      and (is_first or i.provider='execucao') order by i.id for update of i;
  insert into public.asaas_dedupe_archive(source_table,source_id,law_firm_id,preserved_record_id,reason,record_snapshot)
    select 'financial_installments',i.id,p_firm,paid_id,'quitacao_execucao',
      to_jsonb(i)||jsonb_build_object('contract_snapshot',to_jsonb(c),'execution_record_id',e.id)
      from public.financial_installments i join public.financial_contracts c on c.id=i.contract_id
      where i.law_firm_id=p_firm and c.law_firm_id=p_firm and c.client_id=e.client_id and i.id<>paid_id
        and (is_first or i.provider='execucao')
    on conflict(source_table,source_id) do nothing;
  delete from public.financial_installments i using public.financial_contracts c
    where i.contract_id=c.id and i.law_firm_id=p_firm and c.law_firm_id=p_firm and c.client_id=e.client_id and i.id<>paid_id
      and (is_first or i.provider='execucao');
  -- Preserve contracts and their generated-document/lead links, but close
  -- contracts with no active installments left from the settlement.
  update public.financial_contracts c set status='quitado'
    where c.law_firm_id=p_firm and c.client_id=e.client_id and c.id<>paid_contract and is_first
      and not exists(select 1 from public.financial_installments i where i.contract_id=c.id);
  update public.execution_records set settled_at=coalesce(settled_at,now()),settlement_installment_id=paid_id,updated_at=now()
    where id=e.id and law_firm_id=p_firm;
  return true;
end $$;
revoke execute on function public.advos_settle_execution_finance(uuid,uuid) from public,anon,authenticated;
grant execute on function public.advos_settle_execution_finance(uuid,uuid) to service_role;

create or replace function public.advos_record_execution_receipt(
  p_firm uuid,p_record uuid,p_user uuid,p_receipt_id uuid,p_amount bigint,p_date date
)
returns table(id uuid,execution_record_id uuid,amount_cents bigint,receipt_date date,created_at timestamptz)
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare r public.execution_receipts%rowtype; cid uuid;
begin
  if p_firm is null or p_record is null or p_user is null or p_receipt_id is null or
     p_amount is null or p_amount not between 1 and 100000000000 or p_date is null or
     p_date < date '1900-01-01' or p_date > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'Invalid receipt' using errcode='22023';
  end if;
  -- Match duplicate-client cleanup's lock order: client before history.
  select client_id into cid from public.execution_records e where e.id=p_record and e.law_firm_id=p_firm;
  if not found then raise exception 'Execution not found' using errcode='P0002'; end if;
  if cid is not null then perform 1 from public.clients where id=cid and law_firm_id=p_firm for update;end if;
  perform 1 from public.execution_records e where e.id=p_record and e.law_firm_id=p_firm and e.client_id is not distinct from cid for update;
  if not found then raise exception 'Execution not found' using errcode='P0002'; end if;
  insert into public.execution_receipts(id,law_firm_id,execution_record_id,amount_cents,receipt_date,created_by)
    values(p_receipt_id,p_firm,p_record,p_amount,p_date,p_user) on conflict on constraint execution_receipts_pkey do nothing;
  select * into r from public.execution_receipts e where e.id=p_receipt_id and e.law_firm_id=p_firm;
  if not found or r.execution_record_id<>p_record or r.amount_cents<>p_amount or r.receipt_date<>p_date or r.created_by<>p_user then
    raise exception 'Receipt identifier conflict' using errcode='22023';
  end if;
  perform public.advos_settle_execution_finance(p_firm,p_record);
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
    protocolled_at=greatest(k.protocolled_at,d.protocolled_at),
    settled_at=null,settlement_installment_id=coalesce(k.settlement_installment_id,d.settlement_installment_id),updated_at=now()
    where id=k.id and law_firm_id=p_firm;
  update public.execution_receipts set execution_record_id=k.id
    where execution_record_id=d.id and law_firm_id=p_firm;
  delete from public.execution_records where id=d.id and law_firm_id=p_firm;
  perform public.advos_settle_execution_finance(p_firm,k.id);
end $$;
revoke execute on function public.advos_relink_execution_records(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.advos_relink_execution_records(uuid,uuid,uuid) to service_role;
