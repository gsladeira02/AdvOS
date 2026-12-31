import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { readJsonBody, SecurityError, publicErrorMessage } from '@/lib/security';
import { recordSecurityEvent } from '@/lib/audit';
import { getIntegrationConfig } from '@/lib/integrations';
import { financialStatus, allowedFinancialStatus, validDate, lateFeeSettings, asaasLateFeePayload, providerLateFees } from '@/lib/financeSchedule';
import { paymentMethodFromBillingType } from '@/lib/finance';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_STATUS = new Set(['pendente', 'atrasado', 'pago', 'cancelado']);
const ALLOWED_PAYMENT_METHODS = new Set(['', 'nao_definido', 'pix', 'boleto', 'cartao_credito', 'cartao_debito', 'transferencia', 'dinheiro', 'cliente_escolhe', 'outro']);

function clean(value: any) { return String(value ?? '').trim(); }

function asaasBillingTypeFromMethod(method: string, fallback: string) {
  const map: Record<string, string> = { pix: 'PIX', boleto: 'BOLETO', cartao_credito: 'CREDIT_CARD', cliente_escolhe: 'UNDEFINED' };
  if (!method || method === 'nao_definido') return fallback;
  return map[method] || '';
}
function mapAsaasStatus(status?: string) {
  const value = String(status || '').toUpperCase();
  if (['REFUNDED','DELETED','CANCELLED','CANCELED'].includes(value)) return 'cancelado';
  if (['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(value)) return 'pago';
  if (value === 'OVERDUE') return 'atrasado';
  return 'pendente';
}
function asaasPaymentLinks(payment: any, current: any) {
  return { payment_url: payment.paymentLink || payment.invoiceUrl || current.payment_url || null, invoice_url: payment.invoiceUrl || current.invoice_url || null, bank_slip_url: payment.bankSlipUrl || current.bank_slip_url || null, pix_qr_code: payment.pixQrCode || payment.encodedImage || current.pix_qr_code || null, pix_payload: payment.pixCopyPaste || payment.payload || current.pix_payload || null };
}
async function updateAsaasPayment(baseUrl: string, token: string, externalId: string, payload: any) {
  const response = await fetch(`${baseUrl}/payments/${encodeURIComponent(externalId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', accept: 'application/json', 'User-Agent': 'AdvOS', access_token: token },
    body: JSON.stringify(payload),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = json?.errors?.[0]?.description || json?.message || 'O Asaas não permitiu atualizar esta cobrança.';
    throw new SecurityError(`Falha ao atualizar no Asaas: ${message}`, 400);
  }
  return json;
}

async function maybeDeleteEmptyManualContract(admin: any, lawFirmId: string, contractId: string) {
  const { count } = await admin.from('financial_installments').select('id', { count: 'exact', head: true }).eq('law_firm_id', lawFirmId).eq('contract_id', contractId);
  if (Number(count || 0) > 0) return false;
  const { count: generatedCount } = await admin.from('generated_contracts').select('id', { count: 'exact', head: true }).eq('law_firm_id', lawFirmId).eq('financial_contract_id', contractId);
  if (Number(generatedCount || 0) > 0) return false;
  const { error } = await admin.from('financial_contracts').delete().eq('law_firm_id', lawFirmId).eq('id', contractId);
  if (error) throw error;
  return true;
}

// Always read the selected charge on open, even when the table has stale or partial data.
export async function GET(req: Request) {
  try {
    const { profile } = await getCurrentProfile();
    const id = new URL(req.url).searchParams.get('id') || '';
    if (!UUID_RE.test(id)) throw new SecurityError('Cobrança inválida.', 400);
    const admin = createAdminSupabase();
    const { data, error } = await admin.from('financial_installments')
      .select('*, financial_contracts(description, clients(id,name))')
      .eq('law_firm_id', profile.law_firm_id).eq('id',id).maybeSingle();
    if(error) throw error;
    if(!data) throw new SecurityError('Cobrança não encontrada.',404);
    const {raw_payload, financial_contracts, ...installment}=data;
    return NextResponse.json({ok:true, installment:{...installment,...providerLateFees(raw_payload),status:financialStatus(installment.status,installment.due_date,installment.status),financial_contracts,installmentLabel:
      String(raw_payload?.parcela||raw_payload?.Parcela||raw_payload?.installmentNumber||raw_payload?.payment?.installmentNumber||'')}});
  } catch(error:any) {
    return NextResponse.json({ok:false,error:publicErrorMessage(error,'Não foi possível carregar a cobrança.')},{status:error instanceof SecurityError?error.status:400});
  }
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
      .select('id,contract_id,amount,status,paid_at,due_date,payment_method,billing_type,provider,external_id,payment_url,invoice_url,bank_slip_url,pix_qr_code,pix_payload,raw_payload,updated_at,late_interest_monthly_pct,late_fine_type,late_fine_value')
      .eq('law_firm_id', profile.law_firm_id).eq('id', installmentId).maybeSingle();
    if (currentError) throw currentError;
    if (!current?.id) throw new SecurityError('Cobrança não encontrada.', 404);
    if (current.provider === 'execucao') throw new SecurityError('Recebimento por execução. Gerencie na aba Execuções.', 400);

    if (action === 'delete') {
      const { error } = await admin.from('financial_installments').delete().eq('law_firm_id', profile.law_firm_id).eq('id', installmentId);
      if (error) throw error;
      const contractDeleted = current.contract_id ? await maybeDeleteEmptyManualContract(admin, profile.law_firm_id, String(current.contract_id)) : false;
      await recordSecurityEvent({ lawFirmId: profile.law_firm_id, authUserId: session.user.id, eventType: 'finance.installment_deleted', entity: 'financial_installment', entityId: installmentId, req, metadata: { amount: Number(current.amount || 0), status: current.status || null, provider: current.provider || null, external_id: current.external_id || null, empty_contract_deleted: contractDeleted } });
      return NextResponse.json({ ok: true, deleted: true, contractDeleted });
    }

    if (action === 'edit') {
      if(body.expectedUpdatedAt&&body.expectedUpdatedAt!==current.updated_at)throw new SecurityError('Esta cobrança foi atualizada em outra janela. Feche e abra novamente antes de salvar.',409);
      const description = clean(body.description);
      const amount = Number(body.amount);
      const dueDate = clean(body.dueDate);
      const status = clean(body.status);
      const paymentMethod = clean(body.paymentMethod);
      const paidAt = clean(body.paidAt);
      const previousFees=lateFeeSettings({...current,...providerLateFees(current.raw_payload)});
      const fees=lateFeeSettings({...previousFees,...Object.fromEntries(['late_interest_monthly_pct','late_fine_type','late_fine_value'].filter(key=>Object.prototype.hasOwnProperty.call(body,key)).map(key=>[key,body[key]]))});
      const feesChanged=JSON.stringify(fees)!==JSON.stringify(previousFees);

      if (!description || description.length > 500) throw new SecurityError('Informe uma descrição válida (até 500 caracteres).', 400);
      if (!Number.isFinite(amount) || amount < 0) throw new SecurityError('Informe um valor válido.', 400);
      if (dueDate && !validDate(dueDate)) throw new SecurityError('Data de vencimento inválida.', 400);
      if (!ALLOWED_STATUS.has(status)) throw new SecurityError('Status financeiro inválido.', 400);
      if (!ALLOWED_PAYMENT_METHODS.has(paymentMethod)) throw new SecurityError('Forma de pagamento inválida.', 400);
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

      // O vínculo do cliente é imutável pela edição de cobrança; sempre preservar o cadastro atual.
      const clientId = clean(currentContract?.client_id);
      if (clientId) {
        const { data: client, error: clientError } = await admin.from('clients').select('id').eq('id', clientId).eq('law_firm_id', profile.law_firm_id).maybeSingle();
        if (clientError) throw clientError;
        if (!client) throw new SecurityError('O cliente vinculado à cobrança não foi encontrado.', 404);
      }

      const isAsaasCharge = String(current.provider || '').toLowerCase() === 'asaas' && Boolean(current.external_id);
      const previousStatus=financialStatus(current.status,current.due_date,current.status);
      const changedDue=dueDate!==String(current.due_date||'');
      if(!isAsaasCharge && !changedDue && !allowedFinancialStatus(status,dueDate,previousStatus))throw new SecurityError('O status deve respeitar o vencimento; cobranças vencidas só podem passar para pagamento recebido.',400);
      if(!isAsaasCharge && status==='cancelado' && previousStatus==='atrasado')throw new SecurityError('Uma cobrança vencida não pode ser cancelada por aqui.',400);
      let asaasUpdated: any = null;
      if (isAsaasCharge) {
        const existingClientId = String(currentContract?.client_id || '');
        if (String(clientId || '') !== existingClientId) throw new SecurityError('O Asaas não permite trocar o cliente de uma cobrança depois de criada. Mantenha o cliente original para editar os demais dados.', 400);
        if (status !== String(current.status || 'pendente')) throw new SecurityError('O status de uma cobrança Asaas é controlado pelo próprio Asaas e será sincronizado pelo webhook.', 400);
        if (!dueDate) throw new SecurityError('Informe o vencimento para atualizar a cobrança no Asaas.', 400);
        if (!Number.isFinite(amount) || amount <= 0) throw new SecurityError('O Asaas exige um valor maior que zero.', 400);
        const billingType = asaasBillingTypeFromMethod(paymentMethod, String(current.billing_type || '').toUpperCase());
        if (!['PIX', 'BOLETO', 'CREDIT_CARD', 'UNDEFINED'].includes(billingType)) throw new SecurityError('O Asaas só permite Pix, boleto, cartão de crédito ou cliente escolhe neste tipo de atualização. Mantenha a forma de pagamento original.', 400);
        const config = await getIntegrationConfig(profile.law_firm_id, 'asaas');
        if (!config.configured) throw new SecurityError('A integração Asaas não está configurada ou habilitada. Nenhuma alteração foi salva.', 400);
        asaasUpdated = await updateAsaasPayment(config.baseUrl, config.token, String(current.external_id), { billingType, value: amount, dueDate, description, ...(feesChanged?asaasLateFeePayload(fees,previousFees):{}) });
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

      const effectiveStatus = financialStatus(isAsaasCharge ? (asaasUpdated?.status ? mapAsaasStatus(asaasUpdated.status) : current.status) : status,asaasUpdated?.dueDate||dueDate,previousStatus);
      const effectivePaidAt = isAsaasCharge ? (effectiveStatus === 'pago' ? (String(asaasUpdated?.paymentDate||asaasUpdated?.clientPaymentDate||current.paid_at||new Date().toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'})).slice(0,10)) : null) : (status === 'pago' ? (paidAt || current.paid_at || new Date().toISOString().slice(0, 10)) : null);
      const updates: Record<string, any> = { ...fees, ...(isAsaasCharge?providerLateFees(asaasUpdated):{}), contract_id: contractId, amount: isAsaasCharge ? (asaasUpdated?.value ?? amount) : amount, due_date: isAsaasCharge ? (asaasUpdated?.dueDate || dueDate) : (dueDate || null), status: effectiveStatus, paid_at: effectivePaidAt, payment_method: isAsaasCharge ? (paymentMethodFromBillingType(asaasUpdated?.billingType || current.billing_type) || current.payment_method) : (paymentMethod || null), updated_at: new Date().toISOString() };
      if (isAsaasCharge) {
        updates.billing_type = asaasUpdated?.billingType || current.billing_type;
        updates.integration_status = 'atualizada';
        updates.raw_payload = {...(current.raw_payload||{}),...asaasUpdated};
        Object.assign(updates, asaasPaymentLinks(asaasUpdated, current));
      }
      const { data: updated, error } = await admin.from('financial_installments').update(updates)
        .eq('law_firm_id', profile.law_firm_id).eq('id', installmentId)
        .select('id,contract_id,amount,due_date,status,paid_at,payment_method,billing_type,updated_at,payment_url,invoice_url,bank_slip_url,raw_payload,late_interest_monthly_pct,late_fine_type,late_fine_value').single();
      if (error) throw error;

      await recordSecurityEvent({ lawFirmId: profile.law_firm_id, authUserId: session.user.id, eventType: 'finance.installment_edited', entity: 'financial_installment', entityId: installmentId, req, metadata: { before: { amount: Number(current.amount || 0), due_date: current.due_date, status: current.status, paid_at: current.paid_at }, after: { amount, due_date: dueDate || null, status: effectiveStatus, paid_at: updates.paid_at, client_id: clientId || null, description, asaas_synced: isAsaasCharge } } });
      return NextResponse.json({ ok: true, installment: { ...updated, financial_contracts: { description, clients: clientId ? { id: clientId } : null }, asaas_synced: isAsaasCharge } });
    }

    if (String(current.provider || '').toLowerCase() === 'asaas' && current.external_id) throw new SecurityError('Para alterar uma cobrança Asaas, use Editar cobrança. A forma de pagamento será sincronizada com o Asaas.', 400);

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

