'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { notifyWhatsAppSent, notifyWhatsAppError } from '@/lib/desktopNotifications';
import { prepareMessageTemplate } from '@/lib/messageTemplates';
import { isFinancialOverdue, todayBrazil } from '@/lib/financeSchedule';
import { whatsappShareUrl, whatsappUrl } from '@/lib/whatsapp';
import Link from 'next/link';

export type ChargeTemplateOption = {
  id: string;
  name: string;
  slug?: string | null;
  body: string;
  meta_template_name?: string | null;
  meta_template_language?: string | null;
};

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="h-4 w-4 fill-current">
      <path d="M16 3.5A12.4 12.4 0 0 0 5.4 22.3L4 28.5l6.3-1.5A12.4 12.4 0 1 0 16 3.5Zm0 22.6c-2 0-3.8-.6-5.4-1.6l-.4-.2-3.4.8.8-3.3-.3-.4A10.2 10.2 0 1 1 16 26.1Zm5.7-7.6c-.3-.2-1.8-.9-2.1-1-.3-.1-.5-.2-.7.2-.2.3-.8 1-.9 1.2-.2.2-.3.2-.6.1-.3-.2-1.3-.5-2.5-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6l.5-.6c.1-.2.2-.3.3-.5.1-.2 0-.4 0-.6 0-.2-.7-1.7-1-2.3-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.2-1.2 2.9s1.2 3.3 1.4 3.6c.2.2 2.4 3.7 5.8 5.1.8.3 1.5.5 2 .7.8.3 1.6.2 2.2.1.7-.1 1.8-.8 2.1-1.5.3-.7.3-1.4.2-1.5-.1-.2-.3-.3-.6-.4Z" />
    </svg>
  );
}

export function FinanceWhatsappCharge(props: {
  disabled?: boolean;
  paid?: boolean;
  today?: string;
  clientId?: string | null;
  clientName?: string | null;
  phone?: string | null;
  installmentLabel: string;
  amount: number;
  dueDate?: string | null;
  paidAt?: string | null;
  asaasUrl?: string | null;
  firmName?: string | null;
  firmPhone?: string | null;
  userName?: string | null;
  templates: ChargeTemplateOption[];
}) {
  const today=props.today||todayBrazil();
  const templates = useMemo(()=>(props.templates||[]).filter(t=>{
    const identity=t.meta_template_name||t.slug||'';
    if(Boolean(props.paid)!==/pagamento_confirmado/.test(identity))return false;
    if(/cobranca_vencida/.test(identity))return isFinancialOverdue(props.dueDate,today);
    if(/cobranca_vencendo_hoje/.test(identity))return props.dueDate===today;
    return true;
  }),[props.templates,props.paid,props.dueDate,today]);
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState(templates[0]?.id || '');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus({ preventScroll: true });
    return () => triggerRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !sending) {
        event.preventDefault();
        setOpen(false);
      }
    }
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [open, sending]);

  const selectedTemplate = useMemo(() => {
    return templates.find((template) => template.id === selectedId) || templates[0];
  }, [selectedId, templates]);

  const contextValues = useMemo(() => {
    const formattedValue = Number(props.amount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const dueDate = props.dueDate ? new Date(`${props.dueDate}T12:00:00`).toLocaleDateString('pt-BR') : '';
    const firstName = String(props.clientName || '').trim().split(/\s+/)[0] || '';
    return {
      cliente: props.clientName || '',
      primeiro_nome: firstName,
      parcela: props.installmentLabel,
      valor: formattedValue,
      vencimento: dueDate,
      vencimento_iso: props.dueDate || '',
      data_pagamento:props.paidAt||'',
     link_asaas: props.asaasUrl || '',
linha_link_asaas: props.asaasUrl
  ? `Você pode regularizar pelo link abaixo:\n${props.asaasUrl}`
  : 'Para regularizar, entre em contato conosco por este WhatsApp.',
escritorio: props.firmName || 'escritório',
      telefone_escritorio: props.firmPhone || '',
      usuario: props.userName || '',
      usuario_nome_completo: props.userName || '',
    };
  }, [props.clientName, props.installmentLabel, props.amount, props.dueDate, props.paidAt, props.asaasUrl, props.firmName, props.firmPhone, props.userName]);

  const { message, parameters: templateParameters, missing } = useMemo(() => {
    if (!selectedTemplate?.body) return { message: '', parameters: [], missing: [] };
    return prepareMessageTemplate(selectedTemplate.body, contextValues, selectedTemplate);
  }, [selectedTemplate, contextValues]);

  const metaTemplateName = String(selectedTemplate?.meta_template_name || '').trim();
  const metaTemplateLanguage = String(selectedTemplate?.meta_template_language || 'pt_BR').trim() || 'pt_BR';

  const whatsappHref = props.phone ? whatsappUrl(props.phone, message) : whatsappShareUrl(message);

  const conversationHref = useMemo(() => {
    const params = new URLSearchParams();
    if (props.clientId) params.set('cliente', props.clientId);
    if (message) params.set('draft', message);
    return `/app/whatsapp?${params.toString()}`;
  }, [props.clientId, message]);

  function explainConversationDraft() {
    setFeedback('A conversa será aberta com a mensagem pronta. O envio acontece pela central do WhatsApp.');
  }


  async function sendOfficialTemplate() {
    if (sending) return;
    if(missing.length){setFeedback('Campos obrigatórios ausentes: '+missing.join(', '));return;}
    if (!metaTemplateName) {
      setFeedback('Este modelo ainda não tem nome de template oficial da Meta. Cadastre em Modelos de mensagem → Template Meta.');
      return;
    }
    setSending(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: props.phone,
          client_id: props.clientId,
          message,
          mode: 'template',
          template_name: metaTemplateName,
          template_language: metaTemplateLanguage,
          template_parameters: templateParameters,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result?.ok) throw new Error(result?.error || 'Não foi possível enviar o template oficial.');
      setFeedback(null);
      notifyWhatsAppSent(result,props.clientName);
      setOpen(false);
    } catch (error: any) {
      const detail=error?.message || 'Erro ao enviar template oficial pela Meta.';
      setFeedback(detail);notifyWhatsAppError(detail);
    } finally {
      setSending(false);
    }
  }

  if (props.disabled || !templates.length) {
    return (
      <button className="inline-flex h-8 w-8 cursor-not-allowed items-center justify-center rounded-full bg-slate-200 text-slate-400 opacity-70" disabled title="Nenhum modelo de cobrança disponível" type="button">
        <WhatsAppIcon />
      </button>
    );
  }

  return (
    <div className="relative inline-block text-left">
      <button
        type="button"
        className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#25D366] text-white shadow-sm transition hover:scale-105 hover:bg-[#1ebe5d]"
        ref={triggerRef}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={props.paid?"Confirmar pagamento pelo WhatsApp":"Cobrar pelo WhatsApp"}
        aria-label={props.paid?"Confirmar pagamento pelo WhatsApp":"Cobrar pelo WhatsApp"}
      >
        <WhatsAppIcon />
      </button>

      {open && createPortal(
        <div className="fixed inset-0 z-[12000] flex items-center justify-center p-3">
          <div className="absolute inset-0 bg-slate-950/35 backdrop-blur-[1px]" aria-hidden="true" onClick={() => !sending && setOpen(false)} />
          <div className="relative z-10 flex min-h-0 w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#eee4d4] bg-[#fbf7ef] text-left shadow-2xl" style={{ maxHeight: 'calc(100dvh - 24px)' }} role="dialog" aria-modal="true" aria-label="Cobrança pelo WhatsApp">
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#eee4d4] px-4 py-3">
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">Cobrança por WhatsApp</p>
                <h3 className="mt-1 break-safe text-sm font-black text-slate-950">{props.clientName || 'Cliente'}</h3>
              </div>
              <button ref={closeRef} type="button" aria-label="Fechar cobrança" className="btn btn-ghost !min-h-0 !rounded-lg !px-2.5 !py-1.5 text-xs" disabled={sending} onClick={() => setOpen(false)}>Fechar</button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3" data-testid="charge-dialog-content">
              <label className="block text-[10px] font-black uppercase tracking-wide text-slate-500">Modelo de cobrança</label>
              <select className="input mt-2 !rounded-lg !px-3 !py-2 text-xs" value={selectedTemplate?.id || ''} onChange={(event) => setSelectedId(event.target.value)}>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>{template.name}</option>
                ))}
              </select>

              <div className="break-safe mt-3 whitespace-pre-wrap rounded-xl border border-[#eee4d4] bg-white p-3 text-[11px] leading-relaxed text-slate-600">
                {message || 'Selecione um modelo para visualizar a mensagem.'}
              </div>

              {!props.phone && (
                <p className="break-safe mt-2 text-[11px] font-bold text-amber-700">
                  Cliente sem WhatsApp ou telefone cadastrado. O envio pela integração exige um número válido.
                </p>
              )}

              <div className="break-safe mt-2 rounded-xl border border-amber-200 bg-amber-50 p-2 text-[10px] leading-relaxed text-amber-800">
                <b>Envio fora da janela de atendimento:</b> a Meta pode exigir um modelo oficial aprovado.
                {metaTemplateName ? <span> Este modelo está vinculado ao template <b>{metaTemplateName}</b>.</span> : <span> Configure o campo <b>Template Meta</b> em Modelos de mensagem quando necessário.</span>}
              </div>

            </div>
            <div className="grid shrink-0 grid-cols-2 gap-2 border-t border-[#eee4d4] px-3 py-3">
              {feedback && <p role="status" className="break-safe col-span-2 max-h-20 overflow-auto rounded-lg border border-[#eee4d4] bg-white p-2 text-[11px] font-bold text-slate-700">{feedback}</p>}
              {metaTemplateName && (
                <button type="button" className="btn btn-primary col-span-2 !rounded-lg !px-3 !py-2 text-xs" onClick={sendOfficialTemplate} disabled={sending || !props.phone}>
                  {sending ? 'Enviando...' : 'Enviar pela API'}
                </button>
              )}
              {props.clientId && props.phone ? (
                <Link href={conversationHref} className="btn btn-secondary !rounded-lg !px-2 !py-2 text-center text-xs min-w-0 !whitespace-normal" onClick={explainConversationDraft}>
                  Abrir conversa
                </Link>
              ) : (
                <button type="button" className="btn btn-secondary !rounded-lg !px-2 !py-2 text-center text-xs min-w-0 !whitespace-normal" disabled>
                  Cliente sem conversa
                </button>
              )}
              <a href={whatsappHref} target="_blank" rel="noreferrer" className="btn btn-secondary !rounded-lg !px-2 !py-2 text-center text-xs min-w-0 !whitespace-normal">
                Abrir no WhatsApp Web
              </a>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
