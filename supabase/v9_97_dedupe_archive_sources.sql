-- Allow the source types already archived by the atomic deduplication functions.
-- The existing two source types remain valid; no archived rows are deleted.
alter table public.asaas_dedupe_archive
  drop constraint if exists asaas_dedupe_archive_source_table_check;
alter table public.asaas_dedupe_archive
  add constraint asaas_dedupe_archive_source_table_check
  check (source_table in ('financial_installments','financial_contracts','clients','execution_records'));
