-- Transactional duplicate cleanup used by the Importar screen.
-- No data is changed by installing these service-role-only functions.
create or replace function public.advos_import_remove_duplicate_payment(
  p_firm uuid, p_keep uuid, p_duplicate uuid
) returns boolean language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  k public.financial_installments%rowtype;
  d public.financial_installments%rowtype;
  k_client uuid;
  d_client uuid;
  k_paid boolean;
  d_paid boolean;
  k_cancelled boolean;
  d_cancelled boolean;
begin
  if p_keep = p_duplicate then return false; end if;
  perform 1 from public.financial_installments where law_firm_id=p_firm and id in (p_keep,p_duplicate) order by id for update;
  select * into k from public.financial_installments where id=p_keep and law_firm_id=p_firm and provider='asaas';
  if not found then return false; end if;
  select * into d from public.financial_installments where id=p_duplicate and law_firm_id=p_firm and provider='asaas';
  if not found then return false; end if;
  if not coalesce((
    (nullif(btrim(k.external_id),'') is not null and btrim(k.external_id)=btrim(d.external_id))
    or (nullif(btrim(k.import_key),'') is not null and btrim(k.import_key)=btrim(d.import_key))
  ),false) then return false; end if;
  -- A discarded row must not carry an identity missing or different on the kept row.
  if (nullif(btrim(d.external_id),'') is not null and nullif(btrim(k.external_id),'') is distinct from nullif(btrim(d.external_id),''))
     or (nullif(btrim(d.import_key),'') is not null and nullif(btrim(k.import_key),'') is distinct from nullif(btrim(d.import_key),''))
     or k.amount is distinct from d.amount or k.due_date is distinct from d.due_date then return false; end if;
  perform 1 from public.financial_contracts where id in (k.contract_id,d.contract_id) and law_firm_id=p_firm order by id for update;
  select client_id into k_client from public.financial_contracts where id=k.contract_id and law_firm_id=p_firm;
  select client_id into d_client from public.financial_contracts where id=d.contract_id and law_firm_id=p_firm;
  if k_client is null or d_client is distinct from k_client then return false; end if;
  k_paid := k.paid_at is not null or lower(coalesce(k.status,'')) in ('pago','recebido','confirmado','paid','received','confirmed','receivedincash');
  d_paid := d.paid_at is not null or lower(coalesce(d.status,'')) in ('pago','recebido','confirmado','paid','received','confirmed','receivedincash');
  k_cancelled := lower(coalesce(k.status,'')) in ('cancelado','cancelada','cancelled','canceled','refunded','estornado');
  d_cancelled := lower(coalesce(d.status,'')) in ('cancelado','cancelada','cancelled','canceled','refunded','estornado');
  if (d_paid and not k_paid) or ((k_paid or d_paid) and (k_cancelled or d_cancelled))
     or (d.paid_at is not null and d.paid_at is distinct from k.paid_at)
     or (d_cancelled and not k_cancelled) then return false; end if;
  insert into public.asaas_dedupe_archive(source_table,source_id,law_firm_id,preserved_record_id,reason,record_snapshot)
    values ('financial_installments',d.id,p_firm,k.id,'duplicacao_importacao',to_jsonb(d))
    on conflict (source_table,source_id) do nothing;
  delete from public.financial_installments where id=d.id and law_firm_id=p_firm;
  return found;
end $$;

create or replace function public.advos_import_remove_empty_contract(
  p_firm uuid, p_contract uuid
) returns boolean language plpgsql security invoker set search_path = pg_catalog, public as $$
declare c public.financial_contracts%rowtype;
begin
  -- The parent lock protects against concurrent inserts referencing this contract.
  select * into c from public.financial_contracts where id=p_contract and law_firm_id=p_firm for update;
  if not found then return false; end if;
  if not exists (select 1 from public.asaas_dedupe_archive
    where source_table='financial_installments' and law_firm_id=p_firm and record_snapshot->>'contract_id'=p_contract::text)
    then return false; end if;
  if exists (select 1 from public.financial_installments where contract_id=p_contract)
    or exists (select 1 from public.generated_contracts where financial_contract_id=p_contract)
    then return false; end if;
  insert into public.asaas_dedupe_archive(source_table,source_id,law_firm_id,preserved_record_id,reason,record_snapshot)
    values ('financial_contracts',c.id,p_firm,null,'contrato_duplicado_vazio',to_jsonb(c))
    on conflict (source_table,source_id) do nothing;
  delete from public.financial_contracts where id=c.id and law_firm_id=p_firm;
  return found;
end $$;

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
  delete from public.clients where id=d.id and law_firm_id=p_firm;
  return found;
end $$;

revoke execute on function public.advos_import_remove_duplicate_payment(uuid,uuid,uuid) from public, anon, authenticated;
revoke execute on function public.advos_import_remove_empty_contract(uuid,uuid) from public, anon, authenticated;
revoke execute on function public.advos_import_merge_duplicate_client(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.advos_import_remove_duplicate_payment(uuid,uuid,uuid) to service_role;
grant execute on function public.advos_import_remove_empty_contract(uuid,uuid) to service_role;
grant execute on function public.advos_import_merge_duplicate_client(uuid,uuid,uuid) to service_role;
