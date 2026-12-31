import { asaasProgressResponse, type ReportAsaasProgress } from '@/lib/asaasProgress';
import { strongGroups, clientKeys, clientGroupIsSafe, paymentKeys, paymentGroupIsSafe, preferredPayment } from '@/lib/importDedupe';
import { NextResponse } from 'next/server';
import { getCurrentAdminProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { publicErrorMessage } from '@/lib/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type ClientRow = {
  id: string;
  name: string | null;
  doc: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  notes: string | null;
  asaas_customer_id: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  [key: string]: any;
};

type InstallmentRow = {
  id: string;
  contract_id: string | null;
  external_id: string | null;
  import_key: string | null;
  status: string | null;
  paid_at: string | null;
  amount: string | number | null;
  due_date: string | null;
  updated_at: string | null;
  created_at: string | null;
};

function norm(value?: string | null) {
  return String(value || '').trim().toLowerCase();
}

function redirect(req: Request, params: Record<string, string | number>) {
  const url = new URL('/app/integracoes/asaas/importar', req.url);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  return NextResponse.redirect(url, 303);
}

function preferredClient(a: ClientRow, b: ClientRow) {
  const importedA = norm(a.notes).includes('importado do asaas');
  const importedB = norm(b.notes).includes('importado do asaas');
  if (importedA !== importedB) return importedA ? b : a;
  const score = (c: ClientRow) => [c.asaas_customer_id, c.doc, c.email, c.phone, c.whatsapp, c.name, c.address, c.city, c.state, c.postal_code, c.civil_status, c.profession, c.rg, c.rg_uf, c.contract_signed_on, c.contract_total_amount, c.contract_installment_count, c.avatar_path].filter(Boolean).length;
  const sa = score(a);
  const sb = score(b);
  if (sa !== sb) return sa > sb ? a : b;
  return (Date.parse(a.created_at || '') || 0) <= (Date.parse(b.created_at || '') || 0) ? a : b;
}

async function loadAllAsaasInstallments(admin: any, lawFirmId: string) {
  const rows: InstallmentRow[] = [];
  const chunk = 1000;
  for (let from = 0; ; from += chunk) {
    const { data, error } = await admin
      .from('financial_installments')
      .select('id,contract_id,external_id,import_key,status,paid_at,amount,due_date,updated_at,created_at')
      .eq('law_firm_id', lawFirmId)
      .eq('provider', 'asaas')
      .order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(from, from + chunk - 1);
    if (error) throw error;
    rows.push(...((data || []) as InstallmentRow[]));
    if (!data || data.length < chunk) break;
  }
  return rows;
}

async function loadAllClients(admin: any, lawFirmId: string) {
  const rows: ClientRow[] = [];
  const chunk = 1000;
  for (let from = 0; ; from += chunk) {
    const { data, error } = await admin
      .from('clients')
      .select('*')
      .eq('law_firm_id', lawFirmId)
      .order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(from, from + chunk - 1);
    if (error) throw error;
    rows.push(...((data || []) as ClientRow[]));
    if (!data || data.length < chunk) break;
  }
  return rows;
}

async function samePaymentClient(admin: any, lawFirmId: string, group: InstallmentRow[]) {
  const ids = Array.from(new Set(group.map(row => row.contract_id).filter(Boolean)));
  if (!ids.length || group.some(row => !row.contract_id)) return false;
  const { data, error } = await admin.from('financial_contracts').select('id,client_id').eq('law_firm_id', lawFirmId).in('id', ids);
  if (error) throw error;
  return (data || []).length === ids.length && (data || []).every((row: any) => !!row.client_id)
    && new Set((data || []).map((row: any) => row.client_id)).size === 1;
}
async function conversationClients(admin: any, lawFirmId: string, ids: string[]) {
  const { data, error } = await admin.from('whatsapp_conversations').select('client_id').eq('law_firm_id', lawFirmId).in('client_id', ids);
  if (error) throw error;
  return new Set((data || []).map((row: any) => String(row.client_id)));
}

export async function POST(req: Request) {
  const context = await getCurrentAdminProfile();
  return asaasProgressResponse(req, report => deduplicateAsaas(req, context, report));
}

async function deduplicateAsaas(req: Request, { session, profile }: Awaited<ReturnType<typeof getCurrentAdminProfile>>, report: ReportAsaasProgress) {
  report({ stage: 'Carregando cobranças' });
  const admin = createAdminSupabase();
  const lawFirmId = profile.law_firm_id;

  let removedPayments = 0;
  let removedContracts = 0;
  let mergedClients = 0;
  let skippedClients = 0;
  let skippedPayments = 0;

  try {
    // 1) Cobranças Asaas: external_id e import_key são identificadores fortes.
    // Preserva o pagamento confirmado e arquiva cada duplicata em transação.
    const installments = await loadAllAsaasInstallments(admin, lawFirmId);

    const orphanCandidates = new Set<string>();
    const duplicateGroups = strongGroups<InstallmentRow>(installments, paymentKeys);
    let completed = 0;
    report({ stage: 'Limpeza de cobranças', completed, total: duplicateGroups.length });
    for (const bucket of duplicateGroups) {
      const keep = preferredPayment(bucket);
      const duplicates = bucket.filter(row => row.id !== keep.id);
      // Never discard an external identity, conflicting amount/date or payment evidence.
      const knownExternal = bucket.find(row => row.external_id)?.external_id;
      const knownImport = bucket.find(row => row.import_key)?.import_key;
      if (!paymentGroupIsSafe(bucket) || !(await samePaymentClient(admin, lawFirmId, bucket))
        || (knownExternal && !keep.external_id) || (knownImport && !keep.import_key)) {
        skippedPayments += duplicates.length;
        report({ stage: 'Limpeza de cobranças', completed: ++completed, total: duplicateGroups.length });
        continue;
      }
      for (const duplicate of duplicates) {
        const { data, error } = await admin.rpc('advos_import_remove_duplicate_payment', {
          p_firm: lawFirmId, p_keep: keep.id, p_duplicate: duplicate.id,
        });
        if (error) throw error;
        if (data !== true) { skippedPayments++; continue; }
        removedPayments++;
        if (duplicate.contract_id && duplicate.contract_id !== keep.contract_id) orphanCandidates.add(duplicate.contract_id);
      }
      report({ stage: 'Limpeza de cobranças', completed: ++completed, total: duplicateGroups.length });
    }

    // Apaga somente contratos candidatos criados para duplicatas e que ficaram
    // sem parcela. Contratos com qualquer parcela restante são preservados.
    completed = 0;
    report({ stage: 'Limpeza de contratos vazios', completed, total: orphanCandidates.size });
    for (const contractId of Array.from(orphanCandidates)) {
      const { data, error } = await admin.rpc('advos_import_remove_empty_contract', {
        p_firm: lawFirmId, p_contract: contractId,
      });
      if (error) throw error;
      if (data === true) removedContracts++;
      report({ stage: 'Limpeza de contratos vazios', completed: ++completed, total: orphanCandidates.size });
    }

    // 2) Clientes: mescla somente duplicidades com identidade forte (mesmo ID
    // Asaas ou mesmo CPF/CNPJ). E-mail/telefone/nome não bastam para apagar.
    report({ stage: 'Carregando clientes' });
    const clients = await loadAllClients(admin, lawFirmId);

    const duplicateClientGroups = strongGroups<ClientRow>(clients, clientKeys);
    const totalClients = duplicateClientGroups.reduce((sum, group) => sum + group.length - 1, 0);
    completed = 0;
    report({ stage: 'Mesclando clientes duplicados', completed, total: totalClients });
    for (const group of duplicateClientGroups) {
      if (!clientGroupIsSafe(group)) {
        skippedClients += group.length - 1;
        completed += group.length - 1;
        report({ stage: 'Mesclando clientes duplicados', completed, total: totalClients });
        continue;
      }
      const linked = await conversationClients(admin, lawFirmId, group.map(c => c.id));
      // Choose the client with a conversation whenever possible; never sever a conversation.
      const candidates = linked.size ? group.filter(c => linked.has(c.id)) : group;
      let keep = candidates[0];
      for (const candidate of candidates.slice(1)) keep = preferredClient(keep, candidate);
      for (const duplicate of group) {
        if (duplicate.id === keep.id) continue;
        if (linked.has(duplicate.id)) { skippedClients++; report({ stage: 'Mesclando clientes duplicados', completed: ++completed, total: totalClients }); continue; }
        const { data, error } = await admin.rpc('advos_import_merge_duplicate_client', {
          p_firm: lawFirmId, p_keep: keep.id, p_duplicate: duplicate.id,
        });
        if (error) throw error;
        if (data === true) mergedClients++; else skippedClients++;
        report({ stage: 'Mesclando clientes duplicados', completed: ++completed, total: totalClients });
      }
    }

    report({ stage: 'Salvando resultado' });
    await admin.from('activity_logs').insert({
      law_firm_id: lawFirmId,
      auth_user_id: session.user.id,
      action: 'limpou_duplicacoes_asaas',
      entity: 'financial_installments',
    });

    return redirect(req, {
      limpeza: 1,
      cobrancas_removidas: removedPayments,
      contratos_removidos: removedContracts,
      clientes_mesclados: mergedClients,
      clientes_ignorados: skippedClients,
      cobrancas_ignoradas: skippedPayments,
    });
  } catch (error: any) {
    return redirect(req, { erro_limpeza: publicErrorMessage(error, 'Não foi possível concluir a limpeza. Confira os registros antes de repetir.') });
  }
}

