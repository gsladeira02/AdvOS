begin;
alter table public.financial_installments
  add column if not exists late_interest_monthly_pct numeric(5,2),
  add column if not exists late_fine_type text,
  add column if not exists late_fine_value numeric(12,2);
alter table public.financial_installments
  add constraint financial_installments_monthly_interest_valid check (late_interest_monthly_pct is null or late_interest_monthly_pct between 0 and 100),
  add constraint financial_installments_late_fine_valid check (
    (late_fine_type is null and late_fine_value is null) or
    (late_fine_type is not null and late_fine_value is not null and late_fine_value >= 0 and
      ((late_fine_type='percent' and late_fine_value<=100) or (late_fine_type='fixed' and late_fine_value<=9999999999.99)))
  );
notify pgrst,'reload schema';
commit;
