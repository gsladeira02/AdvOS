'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Send, X } from 'lucide-react';
import { AppleDateField } from './AppleDateField';
import { chargeBreakdown } from '@/lib/financeSchedule';
import { filterBatchRows, installmentLabel, prepareBatchCharge, validBatchScope, type BatchChargeKind, type BatchScope, type BatchTemplate, type ChargeContext } from '@/lib/financeBatchCharge';
import { dateBR, money } from '@/lib/utils';

type Props = ChargeContext & { rows: any[]; templates: BatchTemplate[]; today: string; dateFrom?: string; dateTo?: string };
type PreparedRow = { row: any; prepared: ReturnType<typeof prepareBatchCharge> };
type Outcome = { id: string; name: string; due: string; state: 'accepted' | 'failed' | 'uncertain'; detail?: string };
const titleFor = (kind: BatchChargeKind) => kind === 'overdue' ? 'Cobrar todos atrasados' : 'Enviar lembrete de pagamento para todos';

export function FinanceBatchActions({ rows, templates, today, dateFrom, dateTo, firmName, firmPhone, userName }: Props) {
  const [kind, setKind] = useState<BatchChargeKind | null>(null);
  const [scope, setScope] = useState<BatchScope>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [excluded, setExcluded] = useState<string[]>([]);
  const [review, setReview] = useState<PreparedRow[] | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [stopping, setStopping] = useState(false);
  const stop = useRef(false);
  const running = useRef(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const isOpen = kind !== null;

  const candidates = useMemo(() => !kind ? [] : filterBatchRows(rows, kind, scope, from, to, today).map(row => ({ row, prepared: prepareBatchCharge(row, kind, templates, { firmName, firmPhone, userName }, today) })), [rows, kind, scope, from, to, today, templates, firmName, firmPhone, userName]);
  const eligible = candidates.filter(item => item.prepared.ok);
  const selected = eligible.filter(item => !excluded.includes(String(item.row.id)));
  const invalidRange = !validBatchScope(scope, from, to);

  function open(next: BatchChargeKind, button: HTMLButtonElement) {
    trigger.current = button;
    setKind(next); setScope('all'); setFrom(dateFrom || ''); setTo(dateTo || ''); setExcluded([]);
    setReview(null); setOutcomes([]); setDone(false); setStopping(false); stop.current = false;
  }
  function dismiss() { if (!running.current) setKind(null); }
  useEffect(() => {
    if (!isOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    close.current?.focus({ preventScroll: true });
    function key(event: KeyboardEvent) {
      if (document.querySelector('.apple-calendar')) return;
      if (event.key === 'Escape') { if (!running.current) { event.preventDefault(); setKind(null); } }
      if (event.key === 'Tab') {
        const focusable = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary,[tabindex="0"]') || []).filter(el => el.getClientRects().length);
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (first && last && (event.shiftKey ? document.activeElement === first : document.activeElement === last)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      }
    }
    const warn = (event: BeforeUnloadEvent) => { if (running.current) { event.preventDefault(); event.returnValue = ''; } };
    document.addEventListener('keydown', key); window.addEventListener('beforeunload', warn);
    return () => { stop.current = true; document.body.style.overflow = previous; document.removeEventListener('keydown', key); window.removeEventListener('beforeunload', warn); trigger.current?.focus({ preventScroll: true }); };
  }, [isOpen]);

  function updateScope(next: BatchScope) { setScope(next); setExcluded([]); }
  function toggle(id: string) { setExcluded(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]); }
  async function send() {
    if (!kind || !review?.length || running.current || done) return;
    running.current = true; stop.current = false; setSending(true); setOutcomes([]);
    try {
      for (const item of review) {
        if (stop.current) break;
        if (item.prepared.ok === false) continue;
        const base = { id: String(item.row.id), name: item.row.financial_contracts?.clients?.name || 'Cliente', due: item.row.due_date };
        let outcome: Outcome; let pause = false;
        try {
          const response = await fetch('/api/whatsapp/send', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestId: crypto.randomUUID(), finance_charge: { installmentId: item.row.id, kind, snapshot: item.prepared.snapshot } }),
          });
          const result = await response.json();
          if (response.ok && result.ok) outcome = { ...base, state: 'accepted' };
          else {
            outcome = { ...base, state: result.retryAllowed === true ? 'failed' : 'uncertain', detail: result.error || 'Não foi possível confirmar o envio.' };
            pause = [401, 403, 429, 503].includes(response.status) || response.redirected;
          }
        } catch {
          outcome = { ...base, state: 'uncertain', detail: 'Conexão interrompida. Confira o histórico antes de reenviar.' };
          pause = true;
        }
        setOutcomes(current => [...current, outcome]);
        if (pause) break;
        // Respect the existing 90/minute WhatsApp endpoint limit. Never auto-retry.
        if (item !== review[review.length - 1] && !stop.current) await new Promise(resolve => setTimeout(resolve, 900));
      }
    } finally {
      running.current = false; setSending(false); setDone(true);
    }
  }
  const accepted = outcomes.filter(item => item.state === 'accepted').length;
  const failed = outcomes.filter(item => item.state === 'failed').length;
  const uncertain = outcomes.filter(item => item.state === 'uncertain').length;
  const reviewTotal = review?.length || 0;
  const reviewValue = (review || selected).reduce((sum, item) => sum + chargeBreakdown(item.row, today).total, 0);

  return <>
    <div className="finance-batch-actions">
      <button type="button" className="btn btn-secondary" onClick={event => open('reminder', event.currentTarget)}><Bell size={15}/>{titleFor('reminder')}</button>
      <button type="button" className="btn btn-primary" onClick={event => open('overdue', event.currentTarget)}><Send size={15}/>{titleFor('overdue')}</button>
    </div>
    {kind && createPortal(<div className="finance-filter-overlay" onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
      <div className="finance-filter-dialog finance-batch-dialog" ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="finance-filter-heading"><h2 id={titleId}>{titleFor(kind)}</h2><button type="button" ref={close} className="finance-filter-close" aria-label="Fechar envio coletivo" disabled={sending} onClick={dismiss}><X size={20}/></button></header>
        <div className="finance-filter-content finance-batch-content">
          {!review ? <>
            <p className="text-xs text-slate-600">{kind === 'overdue' ? 'Somente cobranças vencidas e em aberto.' : 'Somente cobranças em aberto com vencimento hoje ou no futuro.'} Selecione as parcelas pelo vencimento.</p>
            <fieldset><legend className="label">Vencimento</legend><div className="finance-filter-status finance-batch-scopes">
              {([['all', 'Todas'], ['date', 'Data específica'], ['period', 'Período']] as [BatchScope, string][]).map(([value, label]) => <button key={value} type="button" className={scope === value ? 'is-active' : ''} aria-pressed={scope === value} onClick={() => updateScope(value)}>{label}</button>)}
            </div></fieldset>
            {scope !== 'all' && <div className="finance-filter-dates"><label><span className="label">{scope === 'date' ? 'Data de vencimento' : 'Data inicial'}</span><AppleDateField className="input" type="date" value={from} aria-label={scope === 'date' ? 'Data de vencimento' : 'Data inicial'} onValueChange={value => { setFrom(value); setExcluded([]); }}/></label>{scope === 'period' && <label><span className="label">Data final</span><AppleDateField className="input" type="date" value={to} aria-label="Data final" onValueChange={value => { setTo(value); setExcluded([]); }}/></label>}</div>}
            {invalidRange && <p role="alert" className="text-xs text-red-700">Informe {scope === 'date' ? 'uma data válida' : 'as duas datas e um período válido'}.</p>}
            <div className="finance-batch-summary"><strong>{selected.length} de {candidates.length} selecionada(s)</strong><span>{money(reviewValue)}</span></div>
            {candidates.length > 0 && <>
              <div className="flex flex-wrap items-center justify-between gap-2"><button type="button" className="btn btn-secondary !min-h-0 !py-2 text-xs" disabled={!eligible.length || selected.length === eligible.length} onClick={() => setExcluded([])}>Selecionar todas disponíveis</button><button type="button" className="btn btn-ghost !min-h-0 !py-2 text-xs" disabled={!selected.length} onClick={() => setExcluded(eligible.map(item => String(item.row.id)))}>Desmarcar todas</button></div>
              {candidates.length > eligible.length && <p className="text-xs text-amber-800">{candidates.length - eligible.length} cobrança(s) indisponível(is) para envio. Consulte os motivos abaixo.</p>}
              <div className="finance-batch-list">{candidates.map(({ row, prepared }) => <label key={row.id} className="finance-batch-row"><input type="checkbox" checked={prepared.ok && !excluded.includes(String(row.id))} disabled={!prepared.ok} onChange={() => toggle(String(row.id))}/><span className="min-w-0 flex-1"><strong className="block break-words">{row.financial_contracts?.clients?.name || 'Cliente não vinculado'}</strong><span className="block text-xs text-slate-500">{dateBR(row.due_date)} · {installmentLabel(row)}</span>{prepared.ok === false && <span className="block text-xs text-amber-800">{prepared.reason}</span>}</span><strong className="text-right text-xs">{money(chargeBreakdown(row, today).total)}</strong></label>)}</div>
            </>}
            {!candidates.length && !invalidRange && <p className="text-sm text-slate-500">Nenhuma cobrança encontrada neste filtro.</p>}
          </> : <>
            <div className="finance-batch-summary"><strong>{reviewTotal} mensagem(ns)</strong><span>{money(reviewValue)}</span></div>
            {!sending && !done && <><p className="text-sm">Será enviada uma mensagem individual por cobrança selecionada, usando os modelos oficiais existentes. Um cliente com mais de uma parcela poderá receber mais de uma mensagem.</p><p className="text-xs text-slate-500">Confira os destinatários e mantenha esta janela aberta até terminar.</p><div className="finance-batch-list">{review.map(({ row, prepared }) => <details key={row.id} className="finance-batch-preview"><summary><span>{row.financial_contracts?.clients?.name} · {dateBR(row.due_date)}</span><strong>{money(chargeBreakdown(row, today).total)}</strong></summary>{prepared.ok && <div><p className="font-semibold text-xs">{prepared.templateLabel}</p><p className="whitespace-pre-wrap break-words text-xs">{prepared.payload.message}</p></div>}</details>)}</div></>}
            {(sending || done) && <>
              <progress className="w-full" value={outcomes.length} max={reviewTotal || 1} aria-label="Progresso do envio coletivo"/>
              <p role="status" className="text-sm font-semibold">{sending ? (stopping ? 'Interrompendo após o envio atual…' : `Processando ${outcomes.length} de ${reviewTotal}…`) : 'Envio coletivo finalizado.'}</p>
              <div className="grid grid-cols-2 gap-2 text-xs"><span className="text-green-700">Aceitas pela Meta: {accepted}</span><span className="text-red-700">Não enviadas: {failed}</span><span className="text-amber-800">Sem confirmação: {uncertain}</span><span>Ainda não processadas: {reviewTotal - outcomes.length}</span></div>
              {!!uncertain && <p className="text-xs text-amber-800">Confira o histórico do WhatsApp antes de reenviar mensagens sem confirmação.</p>}
              {!!outcomes.some(item => item.state !== 'accepted') && <div className="finance-batch-list">{outcomes.filter(item => item.state !== 'accepted').map(item => <div key={item.id} className="finance-batch-row"><span><strong className="block">{item.name} · {dateBR(item.due)}</strong><span className="text-xs">{item.detail}</span></span></div>)}</div>}
            </>}
          </>}
        </div>
        <footer className="finance-filter-footer">
          {!review ? <><button type="button" className="btn btn-ghost" onClick={dismiss}>Cancelar</button><button type="button" className="btn btn-primary" disabled={!selected.length || invalidRange} onClick={() => setReview(selected)}>Revisar envio ({selected.length})</button></> : done ? <button type="button" className="btn btn-primary col-span-2" onClick={dismiss}>Concluir</button> : sending ? <button type="button" className="btn btn-secondary col-span-2" disabled={stopping} onClick={() => { stop.current = true; setStopping(true); }}>{stopping ? 'Interrompendo…' : 'Interromper após o envio atual'}</button> : <><button type="button" className="btn btn-ghost" onClick={() => setReview(null)}>Voltar</button><button type="button" className="btn btn-primary" onClick={() => void send()}>Confirmar {reviewTotal} envio(s)</button></>}
        </footer>
      </div>
    </div>, document.body)}
  </>;
}
