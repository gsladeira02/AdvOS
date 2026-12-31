-- One durable row per client, including manual registration of older exports.
create table if not exists public.execution_records (
  id uuid primary key default gen_random_uuid(),
  law_firm_id uuid not null,
  client_id uuid references public.clients(id) on delete set null,
  client_name text not null,
  comarca text,
  registered_at timestamptz not null default now(),
  last_generated_at timestamptz,
  generation_count integer not null default 0 check (generation_count >= 0),
  last_total_cents bigint check (last_total_cents >= 0),
  last_installment_count integer check (last_installment_count >= 0),
  protocolled_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (law_firm_id, client_id)
);
create index if not exists idx_execution_records_firm_generated on public.execution_records(law_firm_id,last_generated_at desc);
alter table public.execution_records enable row level security;
revoke all on table public.execution_records from anon, authenticated;
grant select,insert,update,delete on table public.execution_records to service_role;

create or replace function public.advos_record_execution_generation(p_firm uuid,p_rows jsonb)
returns integer language plpgsql security invoker set search_path=pg_catalog,public as $$
declare affected integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Invalid generation rows';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 200 then
    raise exception 'Invalid generation rows';
  end if;
  insert into public.execution_records(law_firm_id,client_id,client_name,comarca,last_generated_at,generation_count,last_total_cents,last_installment_count)
    select p_firm,c.id,c.name,r.comarca,now(),1,r.total_cents,r.installment_count
    from jsonb_to_recordset(p_rows) as r(client_id uuid,comarca text,total_cents bigint,installment_count integer)
    join public.clients c on c.id=r.client_id and c.law_firm_id=p_firm
  on conflict (law_firm_id,client_id) do update set
    client_name=excluded.client_name,comarca=excluded.comarca,last_generated_at=excluded.last_generated_at,
    generation_count=execution_records.generation_count+1,last_total_cents=excluded.last_total_cents,
    last_installment_count=excluded.last_installment_count,updated_at=now();
  get diagnostics affected=row_count;
  if affected<>jsonb_array_length(p_rows) then raise exception 'Generation client mismatch'; end if;
  return affected;
end $$;
revoke execute on function public.advos_record_execution_generation(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.advos_record_execution_generation(uuid,jsonb) to service_role;

-- Merge history when the existing duplicate-client cleanup merges its owners.
-- Preserve protocol confirmation and the latest actual generation snapshot.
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
  delete from public.execution_records where id=d.id and law_firm_id=p_firm;
end $$;
revoke execute on function public.advos_relink_execution_records(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.advos_relink_execution_records(uuid,uuid,uuid) to service_role;

-- Preserve history during transactional duplicate-client cleanup.
create or replace function public.advos_import_merge_duplicate_client(
  p_firm uuid, p_keep uuid, p_duplicate uuid
) returns boolean language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  k public.clients%rowtype;
  d public.clients%rowtype;
  kd text;
  dd text;
  ka text;
  da text;
  contract_compatible boolean;
  tbl text;
begin
  if p_keep = p_duplicate then return false; end if;
  perform 1 from public.clients where law_firm_id=p_firm and id in (p_keep,p_duplicate) order by id for update;
  select * into k from public.clients where id=p_keep and law_firm_id=p_firm;
  if not found then return false; end if;
  select * into d from public.clients where id=p_duplicate and law_firm_id=p_firm;
  if not found then return false; end if;
  kd := nullif(regexp_replace(coalesce(k.doc,''),'[^0-9]','','g'),'');
  dd := nullif(regexp_replace(coalesce(d.doc,''),'[^0-9]','','g'),'');
  ka := nullif(btrim(k.asaas_customer_id),'');
  da := nullif(btrim(d.asaas_customer_id),'');
  if (kd is not null and dd is not null and kd<>dd) or (ka is not null and da is not null and ka<>da)
    or not coalesce((length(kd) in (11,14) and kd=dd) or (ka is not null and ka=da),false)
    or exists (select 1 from public.whatsapp_conversations where client_id=d.id) then return false; end if;
  -- Never null out an unexpected cross-office link by deleting a client.
  foreach tbl in array array['cases','deadlines','calendar_events','documents','financial_contracts','tasks','generated_contracts','whatsapp_messages','whatsapp_scheduled_messages'] loop
    execute format('select exists(select 1 from public.%I where client_id=$1 and law_firm_id is distinct from $2)',tbl)
      into contract_compatible using d.id,p_firm;
    if contract_compatible then return false; end if;
  end loop;
  if exists (select 1 from public.whatsapp_leads where converted_client_id=d.id and law_firm_id is distinct from p_firm) then return false; end if;
  if exists (select 1 from public.execution_records where client_id=d.id and law_firm_id is distinct from p_firm) then return false; end if;
  contract_compatible :=
    (k.contract_signed_on is null or d.contract_signed_on is null or k.contract_signed_on=d.contract_signed_on)
    and (k.contract_total_amount is null or d.contract_total_amount is null or k.contract_total_amount=d.contract_total_amount)
    and (k.contract_installment_count is null or d.contract_installment_count is null or k.contract_installment_count=d.contract_installment_count);
  insert into public.asaas_dedupe_archive(source_table,source_id,law_firm_id,preserved_record_id,reason,record_snapshot)
    values ('clients',d.id,p_firm,k.id,'cadastro_duplicado_importacao',to_jsonb(d))
    on conflict (source_table,source_id) do nothing;
  update public.clients set
    doc=coalesce(nullif(btrim(k.doc),''),d.doc), email=coalesce(nullif(btrim(k.email),''),d.email),
    phone=coalesce(nullif(btrim(k.phone),''),d.phone), whatsapp=coalesce(nullif(btrim(k.whatsapp),''),d.whatsapp),
    asaas_customer_id=coalesce(ka,da), address=coalesce(nullif(btrim(k.address),''),d.address),
    city=coalesce(nullif(btrim(k.city),''),d.city), state=coalesce(nullif(btrim(k.state),''),d.state),
    postal_code=coalesce(nullif(btrim(k.postal_code),''),d.postal_code),
    civil_status=coalesce(nullif(btrim(k.civil_status),''),d.civil_status), profession=coalesce(nullif(btrim(k.profession),''),d.profession),
    rg=coalesce(nullif(btrim(k.rg),''),d.rg), rg_uf=coalesce(nullif(btrim(k.rg_uf),''),d.rg_uf),
    nationality=coalesce(nullif(btrim(k.nationality),''),d.nationality,''),
    naturalidade=coalesce(nullif(btrim(k.naturalidade),''),d.naturalidade),
    service_id=coalesce(k.service_id,d.service_id),
    avatar_path=coalesce(nullif(btrim(k.avatar_path),''),d.avatar_path),
    avatar_updated_at=case when nullif(btrim(k.avatar_path),'') is null then d.avatar_updated_at else k.avatar_updated_at end,
    client_type=coalesce(nullif(btrim(k.client_type),''),d.client_type),
    notes=case when nullif(btrim(k.notes),'') is null then d.notes when nullif(btrim(d.notes),'') is null or k.notes=d.notes then k.notes else concat_ws(E'\n\n',k.notes,d.notes) end,
    contract_signed_on=case when contract_compatible then coalesce(k.contract_signed_on,d.contract_signed_on) else k.contract_signed_on end,
    contract_total_amount=case when contract_compatible then coalesce(k.contract_total_amount,d.contract_total_amount) else k.contract_total_amount end,
    contract_installment_count=case when contract_compatible then coalesce(k.contract_installment_count,d.contract_installment_count) else k.contract_installment_count end,
    updated_at=now()
    where id=k.id and law_firm_id=p_firm;
  foreach tbl in array array['cases','deadlines','calendar_events','documents','financial_contracts','tasks','generated_contracts','whatsapp_messages','whatsapp_scheduled_messages'] loop
    execute format('update public.%I set client_id=$1 where client_id=$2 and law_firm_id=$3',tbl) using k.id,d.id,p_firm;
  end loop;
  update public.whatsapp_leads set converted_client_id=k.id where converted_client_id=d.id and law_firm_id=p_firm;
  perform public.advos_relink_execution_records(p_firm,d.id,k.id);
  delete from public.clients where id=d.id and law_firm_id=p_firm;
  return found;
end $$;
