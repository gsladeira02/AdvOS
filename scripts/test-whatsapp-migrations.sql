-- Disposable PostgreSQL integration fixture. No production connection or data.
\set ON_ERROR_STOP on
create schema auth;
create role anon no login;
create role authenticated no login;
create role service_role no login bypassrls;
create table auth.users(id uuid primary key);
create table public.law_firms(id uuid primary key);
create table public.whatsapp_conversations(id uuid primary key, law_firm_id uuid not null references public.law_firms(id));
create table public.whatsapp_messages(id uuid primary key, law_firm_id uuid not null, conversation_id uuid, external_id text unique, created_at timestamptz not null, deleted_at timestamptz);
insert into public.law_firms values ('00000000-0000-4000-8000-000000000001');
insert into auth.users values ('00000000-0000-4000-8000-000000000002'),('00000000-0000-4000-8000-000000000003');
insert into public.whatsapp_conversations values ('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001');
insert into public.whatsapp_messages values ('00000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000004','wamid.test','2026-12-18T12:00:00Z',null);
\ir ../supabase/v9_85_whatsapp_history_receipts.sql
\ir ../supabase/v9_86_whatsapp_personal_preferences.sql
-- Reapplication is safe and leaves existing message history intact.
\ir ../supabase/v9_85_whatsapp_history_receipts.sql
\ir ../supabase/v9_86_whatsapp_personal_preferences.sql
set role service_role;
insert into public.whatsapp_personal_preferences(law_firm_id,auth_user_id,target_kind,target_id,conversation_id,preference,value) values
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','conversation','00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000004','draft','Rascunho A'),
('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','conversation','00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000004','draft','Rascunho B');
reset role;
do $$
begin
  if not (select relrowsecurity from pg_class where oid='public.whatsapp_personal_preferences'::regclass) then raise exception 'RLS ausente'; end if;
  if has_table_privilege('authenticated','public.whatsapp_personal_preferences','select') or has_table_privilege('anon','public.whatsapp_personal_preferences','select') then raise exception 'Rascunhos expostos'; end if;
  if (select count(*) from public.whatsapp_personal_preferences)<>2 then raise exception 'Preferências de usuários foram misturadas'; end if;
  if (select count(*) from public.whatsapp_messages)<>1 then raise exception 'Histórico alterado'; end if;
  if exists(select 1 from public.whatsapp_messages where sent_at is not null) then raise exception 'Horário de envio inventado'; end if;
end $$;
