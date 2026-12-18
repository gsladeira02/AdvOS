-- Disposable PostgreSQL integration fixture. No production connection or data.
\set ON_ERROR_STOP on
create schema auth;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create table auth.users(id uuid primary key);
create table public.law_firms(id uuid primary key);
create table public.clients(id uuid primary key);
create table public.whatsapp_conversations(id uuid primary key, law_firm_id uuid not null references public.law_firms(id),last_message_at timestamptz,updated_at timestamptz);
create table public.whatsapp_messages(id uuid primary key default gen_random_uuid(), law_firm_id uuid not null, conversation_id uuid, external_id text unique, created_at timestamptz not null, deleted_at timestamptz, direction text default 'outbound',status text default 'sent',delivered_at timestamptz,read_at timestamptz,error_message text,updated_at timestamptz default now(),client_id uuid,message_type text,body text,sent_by uuid,raw_payload jsonb);
insert into public.law_firms values ('00000000-0000-4000-8000-000000000001');
insert into auth.users values ('00000000-0000-4000-8000-000000000002'),('00000000-0000-4000-8000-000000000003');
insert into public.whatsapp_conversations(id,law_firm_id) values ('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000001');
insert into public.whatsapp_messages(id,law_firm_id,conversation_id,external_id,created_at,deleted_at) values ('00000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000004','wamid.test','2026-12-18T12:00:00Z',null);
\ir ../supabase/v9_85_whatsapp_history_receipts.sql
\ir ../supabase/v9_86_whatsapp_personal_preferences.sql
\ir ../supabase/v9_87_whatsapp_scheduling_receipts.sql
\ir ../supabase/v9_88_whatsapp_client_links.sql
\ir ../supabase/v9_89_whatsapp_confirmed_notices.sql
-- Reapplication is safe and leaves existing message history intact.
\ir ../supabase/v9_85_whatsapp_history_receipts.sql
\ir ../supabase/v9_86_whatsapp_personal_preferences.sql
\ir ../supabase/v9_87_whatsapp_scheduling_receipts.sql
\ir ../supabase/v9_88_whatsapp_client_links.sql
\ir ../supabase/v9_89_whatsapp_confirmed_notices.sql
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

-- Real receipt may arrive before initial message insert; never invent other dates.
select public.whatsapp_apply_receipt('00000000-0000-4000-8000-000000000001','wamid.early','read','2026-12-18T12:05:00Z',null);
insert into public.whatsapp_messages(law_firm_id,conversation_id,external_id,created_at) values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000004','wamid.early',now());
select public.whatsapp_apply_receipt('00000000-0000-4000-8000-000000000001','wamid.early','delivered','2026-12-18T12:04:00Z',null);
select public.whatsapp_apply_receipt('00000000-0000-4000-8000-000000000001','wamid.early','sent','2026-12-18T12:03:00Z',null);
select public.whatsapp_apply_receipt('00000000-0000-4000-8000-000000000001','wamid.early','failed',null,'old failure');
do $$
begin
 if not exists(select 1 from public.whatsapp_messages where external_id='wamid.early' and status='read' and sent_at='2026-12-18T12:03:00Z' and delivered_at='2026-12-18T12:04:00Z' and read_at='2026-12-18T12:05:00Z' and error_message is null) then raise exception 'Receipts regressed';end if;
 if has_table_privilege('authenticated','public.whatsapp_scheduled_messages','select') or has_function_privilege('authenticated','public.whatsapp_claim_scheduled()','execute') then raise exception 'Queue exposed';end if;
end $$;
insert into public.whatsapp_scheduled_messages(id,law_firm_id,conversation_id,created_by,request_id,recipient_phone,scheduled_for,mode,body)
 values('00000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000007','5527999999999',now()-interval '1 minute','text','Teste isolado');
do $$
begin
 if (select count(*) from public.whatsapp_claim_scheduled())<>1 then raise exception 'Claim failed';end if;
 if (select count(*) from public.whatsapp_claim_scheduled())<>0 then raise exception 'Duplicate claim';end if;
end $$;
select public.whatsapp_apply_receipt('00000000-0000-4000-8000-000000000001','wamid.schedule','sent','2026-12-18T12:03:00Z',null,'00000000-0000-4000-8000-000000000006');
select public.whatsapp_apply_receipt('00000000-0000-4000-8000-000000000001','wamid.schedule','sent','2026-12-18T12:03:00Z',null,'00000000-0000-4000-8000-000000000006');
do $$
begin
 if (select count(*) from public.whatsapp_messages where external_id='wamid.schedule' and body='Teste isolado' and status='sent')<>1 then raise exception 'Schedule history recovery failed';end if;
 if not exists(select 1 from public.whatsapp_scheduled_messages where external_id='wamid.schedule' and state='sent') then raise exception 'Schedule reconciliation failed';end if;
end $$;

insert into public.whatsapp_message_links(law_firm_id,message_id,conversation_id,target_kind,target_id) values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000004','case','00000000-0000-4000-8000-000000000009');
do $$
begin
 if has_table_privilege('authenticated','public.whatsapp_message_links','select') then raise exception 'Message links exposed';end if;
 begin
 insert into public.whatsapp_message_links(law_firm_id,message_id,conversation_id,target_kind,target_id) values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000009','case','00000000-0000-4000-8000-000000000009');
 raise exception 'Invalid link accepted';
 exception when check_violation then null;
 end;
end $$;

do $$
begin
 if (select count(*) from public.whatsapp_claim_confirmed_notices('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003'))<>0 then raise exception 'Notice leaked to other employee';end if;
 if (select count(*) from public.whatsapp_claim_confirmed_notices('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'))<>1 then raise exception 'Confirmed notice missing';end if;
 if (select count(*) from public.whatsapp_claim_confirmed_notices('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'))<>0 then raise exception 'Duplicate confirmed notice';end if;
end $$;
