-- At-most-once internal notifications for delayed confirmations.
alter table public.whatsapp_scheduled_messages add column if not exists notified_at timestamptz;
alter table public.whatsapp_send_requests add column if not exists notified_at timestamptz;
create or replace function public.whatsapp_claim_confirmed_notices(p_firm uuid,p_user uuid)
returns table(conversation_id uuid,external_id text)
language sql volatile security invoker set search_path=public,pg_catalog as $$
  with scheduled_candidates as (
    select j.id from public.whatsapp_scheduled_messages j
    where j.law_firm_id=p_firm and j.created_by=p_user and j.notified_at is null
      and j.state in ('sent','delivered','read') and j.external_id like 'wamid.%'
    order by j.updated_at,j.id for update skip locked limit 25
  ), scheduled_notices as (
    update public.whatsapp_scheduled_messages j set notified_at=now()
      from scheduled_candidates c where j.id=c.id returning j.conversation_id,j.external_id
  ), held_candidates as (
    select r.law_firm_id,r.auth_user_id,r.request_id from public.whatsapp_send_requests r
    join public.whatsapp_status_receipts s on s.law_firm_id=r.law_firm_id and s.external_id=r.external_id
    where r.law_firm_id=p_firm and r.auth_user_id=p_user and r.notified_at is null
      and r.state='accepted' and r.held and s.status in ('sent','delivered','read') and r.external_id like 'wamid.%'
    order by r.updated_at,r.request_id for update of r skip locked limit 25
  ), held_notices as (
    update public.whatsapp_send_requests r set notified_at=now()
      from held_candidates c where r.law_firm_id=c.law_firm_id and r.auth_user_id=c.auth_user_id and r.request_id=c.request_id
      returning r.conversation_id,r.external_id
  )
  select * from scheduled_notices union select * from held_notices;
$$;
revoke all on function public.whatsapp_claim_confirmed_notices(uuid,uuid) from public,anon,authenticated;
grant execute on function public.whatsapp_claim_confirmed_notices(uuid,uuid) to service_role;
notify pgrst,'reload schema';
