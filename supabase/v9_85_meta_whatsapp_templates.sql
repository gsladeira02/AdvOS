-- Store the approval state returned by WhatsApp Business Cloud API.
alter table public.message_templates
  add column if not exists meta_template_status text;

create index if not exists message_templates_meta_lookup_idx
  on public.message_templates (law_firm_id, meta_template_name, meta_template_language);
