import { prepareBatchCharge, type BatchChargeKind } from './financeBatchCharge';
import { SecurityError } from './security';
import type { createAdminSupabase } from './supabase/admin';

export async function resolveFinanceBatchCharge(admin: ReturnType<typeof createAdminSupabase>, profile: { law_firm_id: string; full_name?: string | null }, input: any) {
  const id = String(input?.installmentId || '');
  const kind: BatchChargeKind = input?.kind;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || !['reminder', 'overdue'].includes(kind) || typeof input.snapshot !== 'string') {
    throw new SecurityError('Seleção de cobrança inválida.', 400);
  }
  const firm = profile.law_firm_id;
  const [installment, templates, office] = await Promise.all([
    admin.from('financial_installments').select('*,financial_contracts(description,clients(id,name,phone,whatsapp))').eq('law_firm_id', firm).eq('id', id).maybeSingle(),
    admin.from('message_templates').select('id,name,slug,body,active,meta_template_name,meta_template_language,meta_sync_status,meta_sync_ready').eq('law_firm_id', firm).eq('category', 'cobranca').eq('active', true).order('name').order('id'),
    admin.from('law_firms').select('name,phone').eq('id', firm).maybeSingle(),
  ]);
  if (installment.error || templates.error || office.error) throw new SecurityError('Não foi possível verificar a cobrança. Nenhuma mensagem foi enviada.', 503);
  if (!installment.data) throw new SecurityError('Cobrança não encontrada.', 404);
  const prepared = prepareBatchCharge(installment.data, kind, templates.data || [], { firmName: office.data?.name, firmPhone: office.data?.phone, userName: profile.full_name });
  if (prepared.ok === false) throw new SecurityError(prepared.reason, 409);
  if (prepared.snapshot !== input.snapshot) throw new SecurityError('Dados da cobrança alterados após a seleção. Confira novamente antes de enviar.', 409);
  return prepared.payload;
}
