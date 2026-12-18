-- Additive WhatsApp-only queue, API request ledger and webhook receipts.
-- Worker must be explicitly configured after staging validation. No historical
-- message is changed and no cron is started by this migration.
create table if not exists public.whatsapp_scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  law_firm_id uuid not null references public.law_firms(id) on delete cascade,
  conversation_id uuid not null references public.whatsapp_conversations(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  request_id uuid not null,
  recipient_phone text not null,
  client_id uuid references public.clients(id) on delete set null,
  scheduled_for timestamptz not null,
  mode text not null check(mode in ('text','template')),
  body text not null default '' check(length(body)<=4096),
  template_name text,
  template_language text,
  template_parameters jsonb not null default '[]' check(jsonb_typeof(template_parameters)='array'),
  state text not null default 'queued' check(state in ('queued','dispatching','accepted','sent','delivered','read','failed','uncertain','cancelled')),
  claimed_at timestamptz,
  external_id text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(law_firm_id,created_by,request_id)
);
create index if not exists idx_wa_schedule_due on public.whatsapp_scheduled_messages(scheduled_for,id) where state='queued';
create index if not exists idx_wa_schedule_thread on public.whatsapp_scheduled_messages(law_firm_id,conversation_id,scheduled_for desc);
create unique index if not exists idx_wa_schedule_wamid on public.whatsapp_scheduled_messages(law_firm_id,external_id) where external_id is not null;

create table if not exists public.whatsapp_scheduler_heartbeat (
  id boolean primary key default true check(id),
  last_seen_at timestamptz not null default now()
);
alter table public.whatsapp_scheduler_heartbeat enable row level security;
revoke all on public.whatsapp_scheduler_heartbeat from public,anon,authenticated;
grant select,insert,update on public.whatsapp_scheduler_heartbeat to service_role;

create table if not exists public.whatsapp_send_requests (
  law_firm_id uuid not null references public.law_firms(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  fingerprint text not null,
  state text not null default 'dispatching' check(state in ('dispatching','accepted','uncertain','rejected')),
  external_id text,
  message_id uuid,
  conversation_id uuid,
  sent_as text,
  held boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(law_firm_id,auth_user_id,request_id)
);

create table if not exists public.whatsapp_status_receipts (
  law_firm_id uuid not null references public.law_firms(id) on delete cascade,
  external_id text not null,
  status text not null check(status in ('sent','failed','delivered','read')),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  error_message text,
  updated_at timestamptz not null default now(),
  primary key(law_firm_id,external_id)
);
alter table public.whatsapp_scheduled_messages enable row level security;
alter table public.whatsapp_send_requests enable row level security;
alter table public.whatsapp_status_receipts enable row level security;
revoke all on public.whatsapp_scheduled_messages,public.whatsapp_send_requests,public.whatsapp_status_receipts from public,anon,authenticated;
grant select,insert,update,delete on public.whatsapp_scheduled_messages,public.whatsapp_send_requests,public.whatsapp_status_receipts to service_role;

-- Atomic single job claim. Never requeue an already-dispatched job: the remote
-- provider may have accepted it even if the local process died or timed out.
create or replace function public.whatsapp_claim_scheduled() returns setof public.whatsapp_scheduled_messages
language sql volatile security invoker set search_path=public,pg_catalog as $$
  with candidate as (
    select id from public.whatsapp_scheduled_messages
    where state='queued' and scheduled_for<=now()
    order by scheduled_for,id for update skip locked limit 1
  )
  update public.whatsapp_scheduled_messages j
    set state='dispatching',claimed_at=now(),updated_at=now()
    from candidate c where j.id=c.id returning j.*;
$$;
revoke all on function public.whatsapp_claim_scheduled() from public,anon,authenticated;
grant execute on function public.whatsapp_claim_scheduled() to service_role;

create or replace function public.whatsapp_receipt_rank(value text) returns integer
language sql immutable security invoker set search_path=pg_catalog as $$
  select case value when 'read' then 4 when 'delivered' then 3 when 'failed' then 2 when 'sent' then 1 else 0 end;
$$;
revoke all on function public.whatsapp_receipt_rank(text) from public,anon,authenticated;
grant execute on function public.whatsapp_receipt_rank(text) to service_role;

-- Shared transaction advisory lock prevents the race between status webhooks
-- arriving ahead of the initial outbound INSERT and the INSERT itself.
create or replace function public.whatsapp_merge_receipt_on_insert() returns trigger
language plpgsql security invoker set search_path=public,pg_catalog as $$
declare receipt public.whatsapp_status_receipts%rowtype;
begin
  if new.direction<>'outbound' or new.external_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.law_firm_id::text||':'||new.external_id,0));
  select * into receipt from public.whatsapp_status_receipts where law_firm_id=new.law_firm_id and external_id=new.external_id;
  if found then
    new.sent_at=least(new.sent_at,receipt.sent_at);
    new.delivered_at=least(new.delivered_at,receipt.delivered_at);
    new.read_at=least(new.read_at,receipt.read_at);
    if public.whatsapp_receipt_rank(receipt.status)>=public.whatsapp_receipt_rank(new.status) then
      new.status=receipt.status;
      new.error_message=case when receipt.status='failed' then receipt.error_message else null end;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.whatsapp_merge_receipt_on_insert() from public,anon,authenticated;
grant execute on function public.whatsapp_merge_receipt_on_insert() to service_role;
drop trigger if exists trg_whatsapp_merge_receipt_on_insert on public.whatsapp_messages;
create trigger trg_whatsapp_merge_receipt_on_insert before insert on public.whatsapp_messages
for each row execute function public.whatsapp_merge_receipt_on_insert();

create or replace function public.whatsapp_apply_receipt(
  p_firm uuid,p_external text,p_status text,p_event_at timestamptz,p_error text,p_job uuid default null
) returns void language plpgsql security invoker set search_path=public,pg_catalog as $$
declare receipt public.whatsapp_status_receipts%rowtype;
  job public.whatsapp_scheduled_messages%rowtype;
begin
  if p_status not in ('sent','failed','delivered','read') or p_external is null or length(p_external)>512 then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_firm::text||':'||p_external,0));
  insert into public.whatsapp_status_receipts as current_receipt(law_firm_id,external_id,status,sent_at,delivered_at,read_at,error_message)
  values(p_firm,p_external,p_status,
    case when p_status='sent' then p_event_at end,case when p_status='delivered' then p_event_at end,
    case when p_status='read' then p_event_at end,case when p_status='failed' then left(p_error,500) end)
  on conflict(law_firm_id,external_id) do update set
    sent_at=least(current_receipt.sent_at,excluded.sent_at),
    delivered_at=least(current_receipt.delivered_at,excluded.delivered_at),
    read_at=least(current_receipt.read_at,excluded.read_at),
    status=case when public.whatsapp_receipt_rank(excluded.status)>=public.whatsapp_receipt_rank(current_receipt.status) then excluded.status else current_receipt.status end,
    error_message=case when public.whatsapp_receipt_rank(excluded.status)>=public.whatsapp_receipt_rank(current_receipt.status) then excluded.error_message else current_receipt.error_message end,
    updated_at=now()
  returning * into receipt;
  update public.whatsapp_messages m set
    sent_at=least(m.sent_at,receipt.sent_at),delivered_at=least(m.delivered_at,receipt.delivered_at),
    read_at=least(m.read_at,receipt.read_at),
    status=case when public.whatsapp_receipt_rank(receipt.status)>=public.whatsapp_receipt_rank(m.status) then receipt.status else m.status end,
    error_message=case when public.whatsapp_receipt_rank(receipt.status)>=public.whatsapp_receipt_rank(m.status) then receipt.error_message else m.error_message end,
    updated_at=now()
    where m.law_firm_id=p_firm and m.external_id=p_external and m.direction='outbound';
  update public.whatsapp_scheduled_messages j set external_id=p_external,state=receipt.status,
    error_message=receipt.error_message,updated_at=now()
    where j.law_firm_id=p_firm and ((j.external_id=p_external) or (p_job is not null and j.id=p_job and j.external_id is null))
      and j.state in ('dispatching','uncertain','accepted','sent','failed','delivered','read')
      and public.whatsapp_receipt_rank(receipt.status)>=public.whatsapp_receipt_rank(j.state)
    returning j.* into job;
  -- A callback with the official opaque job ID can reconstruct the scheduled
  -- message even if the worker stopped after Meta accepted the request.
  if found and not exists(select 1 from public.whatsapp_messages m where m.law_firm_id=p_firm and m.external_id=p_external) then
    insert into public.whatsapp_messages(law_firm_id,conversation_id,client_id,direction,message_type,body,external_id,status,sent_by,raw_payload,sent_at,delivered_at,read_at,error_message,created_at)
    values(p_firm,job.conversation_id,job.client_id,'outbound',job.mode,job.body,p_external,receipt.status,job.created_by,
      jsonb_build_object('messages',jsonb_build_array(jsonb_build_object('id',p_external)),'advos',jsonb_build_object('scheduled',true,'job_id',job.id,'recovered_from_receipt',true)),
      receipt.sent_at,receipt.delivered_at,receipt.read_at,receipt.error_message,coalesce(job.claimed_at,job.created_at))
    on conflict(external_id) do nothing;
    update public.whatsapp_conversations set last_message_at=greatest(last_message_at,coalesce(job.claimed_at,job.created_at)),updated_at=now()
      where law_firm_id=p_firm and id=job.conversation_id;
  end if;
end $$;
revoke all on function public.whatsapp_apply_receipt(uuid,text,text,timestamptz,text,uuid) from public,anon,authenticated;
grant execute on function public.whatsapp_apply_receipt(uuid,text,text,timestamptz,text,uuid) to service_role;
notify pgrst,'reload schema';
