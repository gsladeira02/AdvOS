-- WhatsApp-only links. No client/financial/legal data is modified.
create table if not exists public.whatsapp_message_links(
  id uuid primary key default gen_random_uuid(),
  law_firm_id uuid not null references public.law_firms(id) on delete cascade,
  message_id uuid not null references public.whatsapp_messages(id) on delete cascade,
  conversation_id uuid not null references public.whatsapp_conversations(id) on delete cascade,
  target_kind text not null check(target_kind in ('installment','financial_contract','generated_contract','case')),
  target_id uuid not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique(law_firm_id,message_id,target_kind,target_id)
);
alter table public.whatsapp_message_links enable row level security;
revoke all on public.whatsapp_message_links from public,anon,authenticated;
grant select,insert,delete on public.whatsapp_message_links to service_role;
create index if not exists idx_wa_message_links_thread on public.whatsapp_message_links(law_firm_id,conversation_id,message_id);
create or replace function public.whatsapp_validate_message_link() returns trigger
language plpgsql security invoker set search_path=public,pg_catalog as $$
begin
 if not exists(select 1 from public.whatsapp_messages m where m.id=new.message_id and m.law_firm_id=new.law_firm_id and m.conversation_id=new.conversation_id and m.deleted_at is null) then
   raise exception 'Invalid WhatsApp message link' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function public.whatsapp_validate_message_link() from public,anon,authenticated;
grant execute on function public.whatsapp_validate_message_link() to service_role;
drop trigger if exists trg_whatsapp_validate_message_link on public.whatsapp_message_links;
create trigger trg_whatsapp_validate_message_link before insert on public.whatsapp_message_links for each row execute function public.whatsapp_validate_message_link();
notify pgrst,'reload schema';
