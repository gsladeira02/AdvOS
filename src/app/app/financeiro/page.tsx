export const dynamic = 'force-dynamic';

import { PageHeader } from '@/components/PageHeader';
import { FinanceiroSpreadsheet } from '@/components/FinanceiroSpreadsheet';
import { ResponsiveFormSection } from '@/components/ResponsiveFormSection';
import { getCurrentProfile } from '@/lib/current';
import { money } from '@/lib/utils';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { DEFAULT_MESSAGE_TEMPLATES } from '@/lib/messageTemplates';
import {templateAvailable} from '@/lib/metaTemplateAvailability';
import { FinanceChargeForm } from '@/components/FinanceChargeForm';
import { chargeBreakdown } from '@/lib/financeSchedule';
import { reconcileFinancialStatus } from '@/lib/financeReconcile';

// Pagination of the database query is independent of the visible table pagination.
async function loadAllInstallments(admin: ReturnType<typeof createAdminSupabase>, firm: string) {
  const rows: any[] = [];
  const size = 500;
  for (let from = 0; ; from += size) {
    const { data, error } = await admin.from('financial_installments')
      .select('*, financial_contracts(description, clients(id,name,doc,email,phone,whatsapp,asaas_customer_id))')
      .eq('law_firm_id', firm).order('due_date', { ascending: true }).order('id')
      .range(from, from + size - 1);
    if (error || !data) throw new Error('Não foi possível carregar todas as cobranças.');
    rows.push(...data);
    if (data.length < size) return rows;
  }
}

export default async function Financeiro() {
  const { profile } = await getCurrentProfile();
  const admin = createAdminSupabase();
  await reconcileFinancialStatus(admin, profile.law_firm_id).catch(()=>{});

  const [installments, clients, firmRes, templatesRes] = await Promise.all([
    loadAllInstallments(admin, profile.law_firm_id),
    admin.from('clients').select('id,name').eq('law_firm_id', profile.law_firm_id).order('name'),
    admin.from('law_firms').select('name,phone').eq('id', profile.law_firm_id).maybeSingle(),
    admin
      .from('message_templates')
      .select('id,name,slug,body,category,active,meta_template_name,meta_template_language,meta_sync_status,meta_sync_ready')
      .eq('law_firm_id', profile.law_firm_id)
      .eq('category', 'cobranca')
      .eq('active', true)
      .order('name').order('id'),
  ]);

  const clientsList = clients.data || [];
  const firm = firmRes.data as any;
  const chargeTemplates = (templatesRes.data?.length ? templatesRes.data.filter(templateAvailable) : DEFAULT_MESSAGE_TEMPLATES.filter((t) => t.category === 'cobranca')).map((template: any) => ({
    id: String(template.id || template.slug || template.name),
    name: String(template.name || 'Modelo de cobrança'),
    slug: String(template.slug || ''),
    body: String(template.body || ''),
    meta_template_name: template.meta_template_name ? String(template.meta_template_name) : '',
    meta_template_language: template.meta_template_language ? String(template.meta_template_language) : 'pt_BR',
  }));

  const total = installments
    .filter((i: any) => i.status !== 'pago')
    .reduce((s: number, i: any) => s + chargeBreakdown(i).total, 0);

  const overdueTotal = installments
    .filter((i: any) => i.status === 'atrasado')
    .reduce((s: number, i: any) => s + chargeBreakdown(i).total, 0);

  return (
    <div>
      <PageHeader
        title="Financeiro"
        subtitle={`Aguardando pagamento: ${money(total - overdueTotal)} • Em atraso: ${money(overdueTotal)}`}
      />

      <FinanceiroSpreadsheet
        installments={installments}
        clients={clientsList}
        firmName={firm?.name}
        firmPhone={firm?.phone}
        userName={profile.full_name}
        templates={chargeTemplates}
      />

      <ResponsiveFormSection title="Nova cobrança">
        <FinanceChargeForm clients={clientsList}/>
      </ResponsiveFormSection>
    </div>
  );
}
