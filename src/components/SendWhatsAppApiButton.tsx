'use client';

import { useState } from 'react';
import { CheckCircle2, Loader2, Send, X } from 'lucide-react';

export default function SendWhatsAppApiButton({
  phone,
  message,
  clientName,
  clientId,
  requiredLink,
  generatedContractId,
}: {
  phone: string;
  message: string;
  clientName?: string;
  clientId?: string | null;
  requiredLink?: string | null;
  generatedContractId?: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [successModal, setSuccessModal] = useState(false);

  async function send() {
    setBusy(true);
    setSent(false);
    setError('');
    try {
      let resolvedMessage = message;
      if (generatedContractId) {
        const ensure = await fetch('/api/signatures/ensure', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ generatedContractId }),
        });
        const ensureData = await ensure.json().catch(() => ({}));
        if (!ensure.ok || !ensureData?.ok || !ensureData?.signatureUrl) {
          throw new Error(ensureData?.error || 'Não foi possível criar o link de assinatura.');
        }
        resolvedMessage = resolvedMessage.replace(/https?:\/\/[^\s]+/g, ensureData.signatureUrl);
        if (!resolvedMessage.includes(ensureData.signatureUrl)) {
          resolvedMessage += `\n\nAcesse o link seguro para visualizar e assinar:\n${ensureData.signatureUrl}`;
        }
      } else if (requiredLink !== undefined && !String(requiredLink || '').trim()) {
        throw new Error('O link de assinatura não foi encontrado.');
      }
      const response = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ phone, message: resolvedMessage, clientId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || 'Não foi possível enviar pela API oficial do WhatsApp.');
      }
      setSent(true);
      setSuccessModal(true);
    } catch (e: any) {
      setError(String(e?.message || 'Não foi possível enviar pela API oficial do WhatsApp.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-stretch gap-1.5 sm:items-end">
      <button type="button" className="btn btn-primary" onClick={send} disabled={busy || !phone || !message}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : sent ? <CheckCircle2 size={15} /> : <Send size={15} />}
        {busy ? 'Enviando pela API…' : sent ? 'Enviado pela API' : 'Enviar pelo WhatsApp'}
      </button>
      {error && <span className="max-w-[320px] text-[11px] font-semibold leading-snug text-red-700">{error}</span>}
      {successModal && <div className="fixed inset-0 z-[12000] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setSuccessModal(false)}}><section className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="whatsapp-sent-title"><button type="button" onClick={()=>setSuccessModal(false)} className="ml-auto grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-100" aria-label="Fechar"><X size={17}/></button><span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-emerald-50 text-emerald-600"><CheckCircle2 size={27}/></span><h2 id="whatsapp-sent-title" className="mt-4 text-lg font-extrabold text-slate-900">Mensagem enviada para {clientName?.trim()||'cliente'}</h2><p className="mt-2 text-sm text-slate-500">O envio foi concluído pela API do WhatsApp.</p><button type="button" className="btn btn-primary mt-5 w-full justify-center" onClick={()=>setSuccessModal(false)}>Fechar</button></section></div>}
    </div>
  );
}
