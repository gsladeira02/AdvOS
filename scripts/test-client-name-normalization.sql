-- Fixture de integração: executado no PostgreSQL descartável da regressão,
-- depois de test-whatsapp-migrations.sql. Nenhum acesso à produção.
\set ON_ERROR_STOP on
begin;

alter table public.clients
  add column name text not null default '',
  add column doc text,
  add column asaas_customer_id text,
  add column notes text;

insert into public.clients(id,name,doc,asaas_customer_id,notes) values
 ('00000000-0000-4000-8000-000000000011','JOÃO DA SILVA','doc-teste-1','cus_test_1','Preservar'),
 ('00000000-0000-4000-8000-000000000012','Maria dos Santos','doc-teste-2',null,'Já padronizado');

\ir ../supabase/v9_90_client_name_normalization.sql

do $$
begin
  if exists (
    select 1 from (values
      ('JOÃO DA SILVA','João da Silva'),
      ('mARIA dOS sANTOS','Maria dos Santos'),
      ('ANA-MARIA DE ÁVILA','Ana-Maria de Ávila'),
      ('JOSÉ D''ÁVILA','José D''Ávila'),
      ('ÉRICA DAS DORES E SOUZA','Érica das Dores e Souza'),
      ('DA SILVA','Da Silva'),
      ('  DE SOUZA  ','  De Souza  '),
      ('JOÃO  DA SILVA','João  da Silva'),
      ('MARIA' || chr(9) || 'DOS SANTOS','Maria' || chr(9) || 'dos Santos'),
      ('',''),
      (null::text,null::text)
    ) as cases(input, expected)
    where public.advos_format_client_name(input) is distinct from expected
       or public.advos_format_client_name(public.advos_format_client_name(input)) is distinct from expected
  ) then raise exception 'Falha na formatação ou idempotência'; end if;

  if not exists(select 1 from public.clients where id='00000000-0000-4000-8000-000000000011'
    and name='João da Silva' and doc='doc-teste-1' and asaas_customer_id='cus_test_1' and notes='Preservar')
  then raise exception 'Migração não preservou dados do cliente'; end if;
  if not exists(select 1 from public.clients where id='00000000-0000-4000-8000-000000000012'
    and name='Maria dos Santos' and doc='doc-teste-2' and notes='Já padronizado')
  then raise exception 'Cadastro já normalizado foi alterado'; end if;
end $$;

-- Cadastro manual e importação/atualização direta pelo Asaas.
insert into public.clients(id,name,doc,asaas_customer_id) values
 ('00000000-0000-4000-8000-000000000013','éRICA de SOUZA','doc-teste-3',null),
 ('00000000-0000-4000-8000-000000000014','PEDRO DOS REIS','doc-teste-4','cus_test_4');

do $$
begin
  if not exists(select 1 from public.clients where id='00000000-0000-4000-8000-000000000013' and name='Érica de Souza')
    or not exists(select 1 from public.clients where id='00000000-0000-4000-8000-000000000014' and name='Pedro dos Reis')
  then raise exception 'Novo cliente não normalizado'; end if;
end $$;

update public.clients set name='MARIA DA CONCEIÇÃO' where id='00000000-0000-4000-8000-000000000013';
insert into public.clients(id,name,doc,asaas_customer_id) values
 ('00000000-0000-4000-8000-000000000014','PEDRO DOS REIS E SILVA','doc-teste-4','cus_test_4')
on conflict(id) do update set name=excluded.name;

\ir ../supabase/v9_90_client_name_normalization.sql

do $$
begin
  if (select count(*) from public.clients) <> 4 then raise exception 'Clientes duplicados ou excluídos'; end if;
  if not exists(select 1 from public.clients where id='00000000-0000-4000-8000-000000000013' and name='Maria da Conceição' and doc='doc-teste-3')
  then raise exception 'Edição manual não normalizada'; end if;
  if not exists(select 1 from public.clients where id='00000000-0000-4000-8000-000000000014' and name='Pedro dos Reis e Silva' and doc='doc-teste-4' and asaas_customer_id='cus_test_4')
  then raise exception 'Importação Asaas não normalizada'; end if;
  if exists(select 1 from public.clients where name is distinct from public.advos_format_client_name(name))
  then raise exception 'Nomes sem normalização'; end if;
end $$;

-- Atualização sem nome não altera nome/identidade.
update public.clients set notes='Nova nota' where id='00000000-0000-4000-8000-000000000011';
do $$
begin
  if not exists(select 1 from public.clients where id='00000000-0000-4000-8000-000000000011' and name='João da Silva' and doc='doc-teste-1' and notes='Nova nota')
  then raise exception 'Atualização de outro campo alterou a identidade'; end if;
end $$;

rollback;
