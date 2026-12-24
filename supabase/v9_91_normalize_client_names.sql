begin;
create or replace function public.advos_normalize_client_name(p_name text, p_client_type text)
returns text language plpgsql immutable strict security invoker set search_path=pg_catalog as $$
declare
  token text; part text; result text := ''; formatted text; word_no integer := 0;
  corporate boolean := lower(p_client_type) in ('pessoa jurídica','pessoa juridica','pj');
begin
  for token in select m[1] from regexp_matches(p_name,'[^[:space:]]+|[[:space:]]+','g') as m loop
    if token ~ '^[[:space:]]+$' then result := result || token; continue; end if;
    word_no := word_no + 1;
    if word_no > 1 and lower(token) in ('da','das','de','do','dos','e') then
      formatted := lower(token);
    elsif corporate and upper(token) in ('LTDA','LTDA.','ME','ME.','EPP','EPP.','EIRELI','SLU','S/A','S.A.','SA','S/S','SPE','SCP','MEI') then
      formatted := upper(token);
    else
      formatted := '';
      for part in select p[1] from regexp_matches(token,'[[:alpha:]]+|[^[:alpha:]]+','g') as p loop
        formatted := formatted || initcap(part);
      end loop;
    end if;
    result := result || formatted;
  end loop;
  return result;
end;
$$;
revoke all on function public.advos_normalize_client_name(text,text) from public,anon,authenticated;
grant execute on function public.advos_normalize_client_name(text,text) to service_role;
create or replace function public.advos_normalize_client_name_trigger()
returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
begin
  new.name := public.advos_normalize_client_name(new.name,coalesce(new.client_type,''));
  return new;
end;
$$;
revoke all on function public.advos_normalize_client_name_trigger() from public,anon,authenticated;
grant execute on function public.advos_normalize_client_name_trigger() to service_role;
drop trigger if exists trg_advos_normalize_client_name on public.clients;
create trigger trg_advos_normalize_client_name before insert or update of name,client_type on public.clients
for each row execute function public.advos_normalize_client_name_trigger();
do $$
begin
 if public.advos_normalize_client_name('JOÃO DA SILVA','pessoa física') <> 'João da Silva'
 or public.advos_normalize_client_name('MARIA DE LOURDES DOS SANTOS','pessoa física') <> 'Maria de Lourdes dos Santos'
 or public.advos_normalize_client_name('ÉRICA D''ÁVILA ANA-MARÍA','pessoa física') <> 'Érica D''Ávila Ana-María'
 or public.advos_normalize_client_name('COMÉRCIO DE ALIMENTOS LTDA','pessoa jurídica') <> 'Comércio de Alimentos LTDA'
 or public.advos_normalize_client_name('João da Silva','pessoa física') <> 'João da Silva'
 then raise exception 'Falha nos testes de normalização de nomes'; end if;
end $$;
update public.clients
set name=public.advos_normalize_client_name(name,coalesce(client_type,''))
where name is distinct from public.advos_normalize_client_name(name,coalesce(client_type,''));
commit;
