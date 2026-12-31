'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { AppleDateField } from '@/components/AppleDateField';
import { executionReceiptBalance, formatBRDate, formatReal, isExecutionReceiptDate, parseExecutionReceiptAmount, type ExecutionReceipt, type ExecutionRecord } from '@/lib/executionShared';

type Props={
  record:ExecutionRecord; name:string; receipts:ExecutionReceipt[]; today:string;
  onSaved:(receipt:ExecutionReceipt)=>void; onClose:()=>void;
};

export function ExecutionReceiptDialog({record,name,receipts,today,onSaved,onClose}:Props){
  const titleId=useId(),amountId=useId(),dateId=useId();
  const [amount,setAmount]=useState(''),[date,setDate]=useState(today);
  const [saving,setSaving]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState('');
  const lock=useRef(false);
  const attempt=useRef<{key:string;id:string}|null>(null);
  const dialog=useRef<HTMLDivElement>(null),amountInput=useRef<HTMLInputElement>(null);
  const closeRef=useRef(onClose);closeRef.current=onClose;
  const received=receipts.reduce((sum,row)=>sum+Number(row.amount_cents),0);
  const balance=executionReceiptBalance(record.last_total_cents,received);
  const cents=parseExecutionReceiptAmount(amount);
  const validDate=isExecutionReceiptDate(date,today);
  const next=cents==null?null:executionReceiptBalance(record.last_total_cents,received+cents);
  const rows=[...receipts].sort((a,b)=>b.receipt_date.localeCompare(a.receipt_date)||b.created_at.localeCompare(a.created_at));
  useEffect(()=>{
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
    amountInput.current?.focus();
    const keyboard=(event:KeyboardEvent)=>{
      if(document.querySelector('.apple-calendar'))return;
      if(event.key==='Escape'){
        if(!lock.current){event.preventDefault();closeRef.current();}
        return;
      }
      if(event.key!=='Tab')return;
      const focusable=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')||[]);
      if(!focusable.length)return;
      const first=focusable[0],last=focusable[focusable.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
    };
    document.addEventListener('keydown',keyboard);
    return()=>{document.removeEventListener('keydown',keyboard);previous?.focus();};
  },[]);
  function close(){if(!lock.current)onClose();}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(lock.current)return;
    if(cents==null||!validDate){setError('Informe um valor positivo e uma data válida.');return;}
    if(next&&next.excess>balance.excess&&!window.confirm('O valor ultrapassa o saldo da execução. Registrar mesmo assim?'))return;
    const key=record.id+'|'+String(cents)+'|'+date;
    try{
      if(!attempt.current||attempt.current.key!==key)attempt.current={key,id:crypto.randomUUID()};
      lock.current=true;setSaving(true);setError('');setSuccess('');
      const response=await fetch('/api/executions/receipts',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({recordId:record.id,receiptId:attempt.current.id,amountCents:cents,date})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok||!result.receipt?.id)throw Error(result.error||'Não foi possível confirmar o lançamento. Tente novamente com os mesmos dados.');
      onSaved(result.receipt as ExecutionReceipt);attempt.current=null;setAmount('');setSuccess('Recebimento registrado.');
      amountInput.current?.focus();
    }catch(err:unknown){
      setError(err instanceof Error?err.message:'Não foi possível confirmar o lançamento. Tente novamente com os mesmos dados.');
    }finally{lock.current=false;setSaving(false);}
  }

  return createPortal(
    <div className="finance-filter-overlay" onClick={event=>{if(event.target===event.currentTarget)close();}}>
      <div ref={dialog} className="finance-filter-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="finance-filter-heading"><div><h2 id={titleId}>Receber valor</h2><p className="mt-1 text-xs text-slate-500">{name}</p></div>
          <button type="button" className="finance-filter-close" disabled={saving} aria-label="Fechar recebimento" onClick={close}><X size={20}/></button>
        </header>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={event=>void submit(event)}>
          <div className="finance-filter-content">
            <div className="grid gap-2 rounded-xl border p-3 text-sm">
              <div className="flex items-center justify-between gap-3"><span>Valor da execução</span><b>{balance.total==null?'Não informado':formatReal(balance.total)}</b></div>
              <div className="flex items-center justify-between gap-3"><span>Recebido</span><b className="text-emerald-700">{formatReal(balance.received)}</b></div>
              <div className="flex items-center justify-between gap-3 border-t pt-2"><span>Falta receber</span><b>{balance.remaining==null?'Não informado':formatReal(balance.remaining)}</b></div>
              {balance.excess>0&&<div className="flex items-center justify-between gap-3 text-xs"><span>Valor excedente</span><b>{formatReal(balance.excess)}</b></div>}
            </div>
            <label htmlFor={amountId}><span className="label">Valor recebido (R$)</span>
              <input ref={amountInput} id={amountId} className="input" type="text" inputMode="decimal" autoComplete="off" placeholder="0,00" value={amount}
                onChange={event=>{setAmount(event.target.value);setSuccess('');setError('');}} disabled={saving} required aria-invalid={amount!==''&&cents==null}/>
            </label>
            <label htmlFor={dateId}><span className="label">Data do recebimento</span>
              <AppleDateField id={dateId} className="input" type="date" value={date} min="1900-01-01" max={today} onValueChange={value=>{setDate(value);setSuccess('');setError('');}} disabled={saving} required/>
            </label>
            {next&&next.remaining!=null&&<p className="text-sm">Saldo após este lançamento: <b>{formatReal(next.remaining)}</b>{next.excess>balance.excess&&<span className="block text-xs">O recebimento ultrapassa o valor da execução.</span>}</p>}
            {next&&next.remaining===0&&balance.remaining!==0&&<p className="rounded-xl border p-3 text-xs">Ao finalizar a quitação, as cobranças anteriores do cliente serão arquivadas e substituídas por um único pagamento recebido por execução.</p>}
            {error&&<p className="text-sm text-red-700" role="alert">{error}</p>}
            {success&&<p className="text-sm text-emerald-700" role="status">{success}</p>}
            {rows.length>0&&<section>
              <h3 className="mb-2 text-sm font-bold">Recebimentos registrados</h3>
              <ul className="divide-y rounded-xl border text-sm">
                {rows.map(row=><li key={row.id} className="flex items-center justify-between gap-3 p-3"><span>{formatBRDate(row.receipt_date)}</span><b>{formatReal(Number(row.amount_cents))}</b></li>)}
              </ul>
            </section>}
          </div>
          <footer className="finance-filter-footer">
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={close}>Fechar</button>
            <button type="submit" className="btn btn-primary" disabled={saving||cents==null||!validDate}>{saving?'Registrando…':'Registrar recebimento'}</button>
          </footer>
        </form>
      </div>
    </div>,document.body
  );
}
