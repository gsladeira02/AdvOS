-- Padronização permanente de nomes de clientes (manual, Asaas e demais importações).
-- Altera apenas a caixa das letras. Preserva espaços, acentos, pontuação e vínculos.
create or replace function public.advos_format_client_name(p_name text)
returns text
language sql
immutable
strict
security invoker
set search_path = pg_catalog
as $$
  select coalesce(string_agg(
    case
      when ord > case when p_name ~ '^[[:space:]]' then 2 else 1 end
        and lower(parts[1]) in ('de', 'da', 'do', 'das', 'dos', 'e')
        then lower(parts[1])
      else initcap(parts[1])
    end, '' order by ord), '')
  from regexp_matches(p_name, '([[:space:]]+|[^[:space:]]+)', 'g')
       with ordinality as chunks(parts, ord);
$$;

create or replace function public.advos_client_name_before_write()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  new.name := public.advos_format_client_name(new.name);
  return new;
end;
$$;

drop trigger if exists trg_advos_client_name_before_write on public.clients;
create trigger trg_advos_client_name_before_write
before insert or update of name on public.clients
for each row execute function public.advos_client_name_before_write();

-- Não recria cadastros nem altera CPF/CNPJ, contratos ou outras informações.
-- Os gatilhos de auditoria/updated_at existentes continuam ativos.
update public.clients
set name = public.advos_format_client_name(name)
where name is distinct from public.advos_format_client_name(name);
