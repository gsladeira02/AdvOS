-- Additive migration; no historical timestamps are inferred or backfilled.
-- Apply and validate in staging before publishing code that writes sent_at.
alter table public.whatsapp_messages
  add column if not exists sent_at timestamptz;
create index if not exists idx_whatsapp_messages_history_cursor
  on public.whatsapp_messages(law_firm_id, conversation_id, created_at desc, id desc)
  where deleted_at is null;
notify pgrst, 'reload schema';
