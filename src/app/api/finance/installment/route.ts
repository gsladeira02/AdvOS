import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { readJsonBody, SecurityError, publicErrorMessage } from '@/lib/security';
import { recordSecurityEvent } from '@/lib/audit';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_STATUS = new Set(['pendente', 'atrasado', 'pago']);
const ALLOWED_PAYMENT_METHODS = new Set(['', 'nao_definido', 'pix', 'boleto', 'cartao_credito', 'cartao_debito', 'transferencia', 'dinheiro', 'cliente_escolhe', 'outro']);

function clean(value: any) { return String(value ?? '').trim(); }

async function maybeDeleteEmptyManualContract(admin: any, lawFirmId: string, contractId: string) {
  const { count } = await admin.from('financial_installments').select('id', { count: 'exact', head: true }).eq('law_firm_id', lawFirmId).eq('contract_id', contractId);
  if (Number(count || 0) > 0) return false;
  const { count: generatedCount } = await admin.from('generated_contracts').select('id', { count: 'exact', head: true }).eq('law_firm_id', lawFirmId).eq('financial_contract_id', contractId);
  if (Number(generatedCount || 0) > 0) return false;
  const { error } = await admin.from('financial_contracts').delete().eq('law_firm_id', lawFirmId).eq('id', contractId);
  if (error) throw error;
  return true;
}

export async function POST(req: Request) {
  try {
    const { session, profile } = await getCurrentProfile();
    const body = await readJsonBody(req, 32768);
    const installmentId = clean(body.installmentId || body.id);
    const action = clean(body.action || 'update');
    if (!UUID_RE.test(installmentId)) throw new SecurityError('Cobrança inválida.', 400);

    const admin = createAdminSupabase();
    const { data: current, error: currentError } = await admin.from('financial_installments')
      .select('id,contract_id,amount,status,paid_at,due_date,payment_method,billing_type,provider,external_id')
      .eq('law_firm_id', profile.law_firm_id).eq('id', installmentId).maybeSingle();
    if (currentError) throw currentError;
    if (!current?.id) throw new SecurityError('Cobrança não encontrada.', 404);

    if (action === 'delete') {
      const { error } = await admin.from('financial_installments').delete().eq('law_firm_id', profile.law_firm_id).eq('id', installmentId);
      if (error) throw error;
      const contractDeleted = current.contract_id ? await maybeDeleteEmptyManualContract(admin, profile.law_firm_id, String(current.contract_id)) : false;
      await recordSecurityEvent({ lawFirmId: profile.law_firm_id, authUserId: session.user.id, eventType: 'finance.installment_deleted', entity: 'financial_installment', entityId: installmentId, req, metadata: { amount: Number(current.amount || 0), status: current.status || null, provider: current.provider || null, external_id: current.external_id || null, empty_contract_deleted: contractDeleted } });
      return NextResponse.json({ ok: true, deleted: true, contractDeleted });
    }

    if (action === 'edit') {
      const description = clean(body.description);
      const amount = Number(body.amount);
      const dueDate = clean(body.dueDate);
      const status = clean(body.status);
      const paymentMethod = clean(body.paymentMethod);
      const clientId = clean(body.clientId);
      const paidAt = clean(body.paidAt);

      if (!description || description.length > 500) throw new SecurityError('Informe uma descrição válida (até 500 caracteres).', 400);
      if (!Number.isFinite(amount) || amount < 0) throw new SecurityError('Informe um valor válido.', 400);
      if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new SecurityError('Data de vencimento inválida.', 400);
      if (!ALLOWED_STATUS.has(status)) throw new SecurityError('Status financeiro inválido.', 400);
      if (!ALLOWED_PAYMENT_METHODS.has(paymentMethod)) throw new SecurityError('Forma de pagamento inválida.', 400);
      if (clientId && !UUID_RE.test(clientId)) throw new SecurityError('Cliente inválido.', 400);
      if (clientId) {
        const { data: client, error } = await admin.from('clients').select('id').eq('id', clientId).eq('law_firm_id', profile.law_firm_id).maybeSingle();
        if (error) throw error;
        if (!client) throw new SecurityError('Cliente não encontrado neste escritório.', 404);
      }
      if (status === 'pago' && paidAt && !/^\d{4}-\d{2}-\d{2}$/.test(paidAt)) throw new SecurityError('Data de pagamento inválida.', 400);

      let contractId = current.contract_id;
      let contractInstallmentCount = 0;
      let currentContract: any = null;
      if (contractId) {
        const [{ data: contract, error: contractReadError }, { count, error: countError }] = await Promise.all([
          admin.from('financial_contracts').select('id,description,client_id,total_amount').eq('law_firm_id', profile.law_firm_id).eq('id', contractId).maybeSingle(),
          admin.from('financial_installments').select('id', { count: 'exact', head: true }).eq('law_firm_id', profile.law_firm_id).eq('contract_id', contractId),
        ]);
        if (contractReadError) throw contractReadError;
        if (countError) throw countError;
        currentContract = contract;
        contractInstallmentCount = Number(count || 0);
      }

      const contractNeedsSplit = Boolean(contractId && contractInstallmentCount > 1 && currentContract &&
        (String(currentContract.description || '') !== description || String(currentContract.client_id || '') !== String(clientId || '')));

      if (!contractId || contractNeedsSplit) {
        const { data: contract, error: contractError } = await admin.from('financial_contracts').insert({
          law_firm_id: profile.law_firm_id, client_id: clientId || null, description, total_amount: amount, status: 'ativo',
        }).select('id').single();
        if (contractError || !contract?.id) throw contractError || new Error('Não foi possível criar o vínculo financeiro.');
        contractId = contract.id;
      } else if (currentContract) {
        const contractUpdate: Record<string, any> = { description, client_id: clientId || null };
        if (contractInstallmentCount <= 1) contractUpdate.total_amount = amount;
        const { error: contractError } = await admin.from('financial_contracts').update(contractUpdate)
          .eq('law_firm_id', profile.law_firm_id).eq('id', contractId);
        if (contractError) throw contractError;
      }

      const updates = { contract_id: contractId, amount, due_date: dueDate || null, status, paid_at: status === 'pago' ? (paidAt || current.paid_at || new Date().toISOString().slice(0, 10)) : null, payment_method: paymentMethod || null, updated_at: new Date().toISOString() };
      const { data: updated, error } = await admin.from('financial_installments').update(updates)
        .eq('law_firm_id', profile.law_firm_id).eq('id', installmentId)
        .select('id,contract_id,amount,due_date,status,paid_at,payment_method,billing_type,updated_at').single();
      if (error) throw error;

      await recordSecurityEvent({ lawFirmId: profile.law_firm_id, authUserId: session.user.id, eventType: 'finance.installment_edited', entity: 'financial_installment', entityId: installmentId, req, metadata: { before: { amount: Number(current.amount || 0), due_date: current.due_date, status: current.status, paid_at: current.paid_at }, after: { amount, due_date: dueDate || null, status, paid_at: updates.paid_at, client_id: clientId || null, description } } });
      return NextResponse.json({ ok: true, installment: { ...updated, financial_contracts: { description, clients: clientId ? { id: clientId } : null } } });
    }

    const paymentMethod = clean(body.paymentMethod || body.payment_method);
    if (!ALLOWED_PAYMENT_METHODS.has(paymentMethod)) throw new SecurityError('Forma de pagamento inválida.', 400);
    const { data: updated, error } = await admin.from('financial_installments')
      .update({ payment_method: paymentMethod || null, updated_at: new Date().toISOString() })
      .eq('law_firm_id', profile.law_firm_id).eq('id', installmentId)
      .select('id,payment_method,updated_at').single();
    if (error) throw error;
    await recordSecurityEvent({ lawFirmId: profile.law_firm_id, authUserId: session.user.id, eventType: 'finance.payment_method_changed', entity: 'financial_installment', entityId: installmentId, req, metadata: { from: current.payment_method || null, to: paymentMethod || null } });
    return NextResponse.json({ ok: true, installment: updated });
  } catch (error: any) {
    const status = error instanceof SecurityError ? error.status : 400;
    return NextResponse.json({ ok: false, error: publicErrorMessage(error, 'Não foi possível atualizar a cobrança.') }, { status });
  }
}
