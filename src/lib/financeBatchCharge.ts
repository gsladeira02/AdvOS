import { chargeBreakdown, financialStatus, todayBrazil, validDate } from './financeSchedule';
import { prepareMessageTemplate } from './messageTemplates';
import { templateAvailable, type MetaTemplateAvailability } from './metaTemplateAvailability';
import { normalizeBrazilPhone } from './whatsapp';

export type BatchChargeKind = 'reminder' | 'overdue';
export type BatchScope = 'all' | 'date' | 'period';
export type BatchTemplate = MetaTemplateAvailability & {
  id: string; name: string; slug?: string | null; body: string; meta_template_language?: string | null;
};
export type ChargeContext = { firmName?: string | null; firmPhone?: string | null; userName?: string | null };

// Both the individual action and the bulk flow use the same installment description and URL.
export function chargeUrl(installment: any) {
  return installment.invoice_url || installment.payment_url || installment.bank_slip_url || '';
}
export function installmentLabel(installment: any) {
  const text = String(installment.financial_contracts?.description || installment.raw_payload?.descricao || installment.raw_payload?.description || '').trim();
  const explicit = String(installment.raw_payload?.parcela || installment.raw_payload?.Parcela || installment.raw_payload?.installmentNumber || installment.raw_payload?.payment?.installmentNumber || '').trim();
  if (explicit) return explicit;
  const match = text.match(/(?:parcela|parc\.?|prestação)\s*(?:n[ºo°.]*)?\s*([0-9]+(?:\s*\/\s*[0-9]+)?)/i);
  return match?.[1] ? `Parcela ${match[1].replace(/\s+/g, '')}` : text || 'Cobrança de honorários';
}

export function isBatchEligible(row: any, kind: BatchChargeKind, today = todayBrazil()) {
  if (!validDate(String(row?.due_date || '')) || !['pendente', 'atrasado'].includes(row?.status)) return false;
  const status = financialStatus(row.status, row.due_date, row.status, today);
  return kind === 'overdue' ? status === 'atrasado' : status === 'pendente';
}

export function validBatchScope(scope: BatchScope, from: string, to: string) {
  if (scope === 'all') return true;
  if (scope === 'date') return validDate(from);
  return scope === 'period' && validDate(from) && validDate(to) && from <= to;
}
export function filterBatchRows(rows: any[], kind: BatchChargeKind, scope: BatchScope, from: string, to: string, today = todayBrazil()) {
  if (!validBatchScope(scope, from, to)) return [];
  const seen = new Set<string>();
  return rows.filter(row => {
    const id = String(row.id || '');
    if (!id || seen.has(id) || !isBatchEligible(row, kind, today)) return false;
    if (scope === 'date' && row.due_date !== from || scope === 'period' && (row.due_date < from || row.due_date > to)) return false;
    seen.add(id);
    return true;
  }).sort((a,b) => String(a.due_date).localeCompare(String(b.due_date)) || String(a.id).localeCompare(String(b.id)));
}

function templateFor(row: any, kind: BatchChargeKind, templates: BatchTemplate[], today: string) {
  // Never send a message claiming that a future installment is due today.
  const names = kind === 'overdue' ? ['cobranca_vencida'] : row.due_date === today ? ['cobranca_vencendo_hoje', 'lembrete_pagamento'] : ['lembrete_pagamento'];
  for (const name of names) {
    const match = templates.find(t => templateAvailable(t) && t.meta_template_name === name && (t.meta_template_language || 'pt_BR') === 'pt_BR' && t.body?.trim());
    if (match) return match;
  }
}

export type BatchChargePayload = {
  clientId: string; phone: string; message: string; templateName: string; templateLanguage: string; templateParameters: string[];
};
export type BatchPreparation = { ok: true; payload: BatchChargePayload; snapshot: string; templateLabel: string } | { ok: false; reason: string };

export function prepareBatchCharge(row: any, kind: BatchChargeKind, templates: BatchTemplate[], context: ChargeContext, today = todayBrazil()): BatchPreparation {
  if (!isBatchEligible(row, kind, today)) return { ok: false, reason: 'A cobrança não está mais elegível.' };
  const client = row.financial_contracts?.clients;
  const phone = normalizeBrazilPhone(client?.whatsapp || client?.phone);
  if (!client?.id || !client?.name || !/^55\d{10,11}$/.test(phone)) return { ok: false, reason: 'Cliente sem WhatsApp válido.' };
  const template = templateFor(row, kind, templates, today);
  if (!template) return { ok: false, reason: 'Modelo oficial da Meta indisponível para este vencimento.' };
  const amount = chargeBreakdown(row, today).total;
  const { message, parameters, missing } = prepareMessageTemplate(template.body, {
    cliente: client.name, parcela: installmentLabel(row), valor: amount, vencimento_iso: row.due_date,
    link_asaas: chargeUrl(row), escritorio: context.firmName, telefone_escritorio: context.firmPhone,
    usuario: context.userName, usuario_nome_completo: context.userName,
  }, template);
  if (missing.length || !message) return { ok: false, reason: 'Campos do modelo ausentes: ' + (missing.join(', ') || 'mensagem') };
  const payload = { clientId: String(client.id), phone, message, templateName: template.meta_template_name!, templateLanguage: template.meta_template_language || 'pt_BR', templateParameters: parameters };
  // Not an authorization token: compare the reviewed content to the freshly loaded DB data.
  const snapshot = JSON.stringify([row.id, row.due_date, amount, template.id, payload]);
  return { ok: true, payload, snapshot, templateLabel: template.name };
}
