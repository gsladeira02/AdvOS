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

export default async function Financeiro() {
  const { profile } = await getCurrentProfile();
  const admin = createAdminSupabase();
  await reconcileFinancialStatus(admin, profile.law_firm_id).catch(()=>{});

  const [items, clients, firmRes, templatesRes] = await Promise.all([
    admin
      .from('financial_installments')
      .select('*, financial_contracts(description, clients(id,name,doc,email,phone,whatsapp,asaas_customer_id))')
      .eq('law_firm_id', profile.law_firm_id)
      .order('due_date', { ascending: true }),
    admin.from('clients').select('id,name').eq('law_firm_id', profile.law_firm_id).order('name'),
    admin.from('law_firms').select('name,phone').eq('id', profile.law_firm_id).maybeSingle(),
    admin
      .from('message_templates')
      .select('id,name,slug,body,category,active,meta_template_name,meta_template_language,meta_sync_status,meta_sync_ready')
      .eq('law_firm_id', profile.law_firm_id)
      .eq('category', 'cobranca')
      .eq('active', true)
      .order('name'),
  ]);

  const installments = items.data || [];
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
