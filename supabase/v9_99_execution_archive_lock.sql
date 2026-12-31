-- Serialize Asaas import with the client's full execution settlement.
-- Run the archive lookup after acquiring the same client lock as the receipt RPC.
create or replace function public.advos_prevent_execution_charge_reimport()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.provider='asaas' then
    perform 1 from public.clients cl
      join public.financial_contracts c on c.client_id=cl.id and c.law_firm_id=cl.law_firm_id
      where c.id=new.contract_id and c.law_firm_id=new.law_firm_id
      for update of cl;
    if public.advos_is_execution_archived_charge(new.law_firm_id,new.external_id,new.import_key) then
      raise exception 'Charge was settled by execution' using errcode='P0098';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.advos_prevent_execution_charge_reimport() from public,anon,authenticated;
