-- Personal organisation, separate from shared department/closure state.
-- Never expose personal drafts to other employees.
create table if not exists public.whatsapp_personal_preferences (
  law_firm_id uuid not null references public.law_firms(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  target_kind text not null check (target_kind in ('conversation','contact','message')),
  target_id uuid not null,
  conversation_id uuid references public.whatsapp_conversations(id) on delete cascade,
  preference text not null check (preference in ('favorite','pinned','archived','muted','draft')),
  value text not null check (length(value) <= 16000),
  updated_at timestamptz not null default now(),
  primary key (law_firm_id,auth_user_id,target_kind,target_id,preference)
);
alter table public.whatsapp_personal_preferences enable row level security;
revoke all on public.whatsapp_personal_preferences from anon,authenticated;
grant select, insert, update, delete on public.whatsapp_personal_preferences to service_role;
create index if not exists idx_whatsapp_personal_preferences_thread
  on public.whatsapp_personal_preferences(law_firm_id,auth_user_id,conversation_id)
  where target_kind='message';
notify pgrst, 'reload schema';
