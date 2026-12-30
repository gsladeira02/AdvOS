'use client';
import { AppleDateField } from '@/components/AppleDateField';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, Save, Trash2, X } from 'lucide-react';
import {financialStatus,allowedFinancialStatus,chargeBreakdown} from '@/lib/financeSchedule';
import { PAYMENT_METHOD_OPTIONS } from '@/lib/finance';

type ClientOption = { id: string; name: string };
type Details = { description:string; amount:string; dueDate:string; status:string; paidAt:string; paymentMethod:string; clientName:string; provider:string; externalId:string; installmentLabel:string; updatedAt:string; late_interest_monthly_pct:string; late_fine_type:string; late_fine_value:string };
function paymentMethod(method?:string|null,billingType?:string|null){
 return method||({PIX:'pix',BOLETO:'boleto',CREDIT_CARD:'cartao_credito',UNDEFINED:'cliente_escolhe'}[String(billingType||'').toUpperCase()]||'');
}
export function FinanceInstallmentActions({ installmentId,paymentMethod:initialMethod,billingType,provider='',externalId='',onUpdated,onSaved,onDeleted,compact=false }: {
 installmentId:string; paymentMethod?:string|null; billingType?:string|null; description?:string; amount?:number; dueDate?:string|null; status?:string; paidAt?:string|null; clientId?:string; clientName?:string; provider?:string; externalId?:string; clients?:ClientOption[]; onUpdated?:(v:string)=>void; onSaved?:(v:any)=>void; onDeleted?:()=>void; compact?:boolean;
}) {
 const inferred=paymentMethod(initialMethod,billingType);
 const [method,setMethod]=useState(inferred),[busy,setBusy]=useState(false),[error,setError]=useState(''),[editing,setEditing]=useState(false),[loading,setLoading]=useState(false);
 const [form,setForm]=useState<Details|null>(null);
 const readRequest=useRef<AbortController|null>(null);
 const locked=useRef(false);
 const isAsaas=String(form?.provider||provider).toLowerCase()==='asaas'&&Boolean(form?.externalId||externalId);
 useEffect(()=>{setMethod(inferred)},[inferred]);
 useEffect(()=>()=>readRequest.current?.abort(),[]);
 function closeEditor(){if(locked.current)return;readRequest.current?.abort();setEditing(false);setForm(null);setError('');setLoading(false);}
 async function openEditor(){
  if(locked.current)return;
  readRequest.current?.abort();
  const controller=new AbortController();readRequest.current=controller;
  setError('');setForm(null);setEditing(true);setLoading(true);
  try{
    const response=await fetch('/api/finance/installment?id='+encodeURIComponent(installmentId),{cache:'no-store',signal:controller.signal});
    const result=await response.json().catch(()=>({}));
    if(!response.ok||!result.ok||!result.installment)throw new Error(result.error||'Não foi possível carregar a cobrança.');
    if(controller.signal.aborted)return;
    const i=result.installment;
    setForm({description:i.financial_contracts?.description||'',amount:String(i.amount??0),dueDate:i.due_date||'',status:i.status||'pendente',paidAt:i.paid_at||'',paymentMethod:paymentMethod(i.payment_method,i.billing_type),clientName:i.financial_contracts?.clients?.name||'Sem cliente vinculado',provider:i.provider||'',externalId:i.external_id||'',installmentLabel:i.installmentLabel||'',updatedAt:i.updated_at||'',late_interest_monthly_pct:String(i.late_interest_monthly_pct??''),late_fine_type:i.late_fine_type||'',late_fine_value:String(i.late_fine_value??'')});
  }catch(e:any){if(!controller.signal.aborted)setError(e?.message||'Não foi possível carregar a cobrança.');}
  finally{if(!controller.signal.aborted)setLoading(false);}
 }
 async function request(payload:any){const response=await fetch('/api/finance/installment',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({installmentId,...payload})});const result=await response.json().catch(()=>({}));if(!response.ok||!result?.ok)throw new Error(result?.error||'Não foi possível salvar a cobrança.');return result;}
 async function saveMethod(next:string){if(locked.current)return;locked.current=true;const prev=method;setMethod(next);setBusy(true);setError('');try{await request({action:'update',paymentMethod:next});onUpdated?.(next);}catch(e:any){setMethod(prev);setError(e?.message||'Falha ao salvar.');}finally{setBusy(false);locked.current=false;}}
 async function saveDetails(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!form||locked.current)return;
  locked.current=true;setBusy(true);setError('');
  try{const {description,amount,dueDate,status,paidAt,paymentMethod,updatedAt,late_interest_monthly_pct,late_fine_type,late_fine_value}=form;const result=await request({action:'edit',description,amount,dueDate,status,paidAt,paymentMethod,late_interest_monthly_pct,late_fine_type,late_fine_value,expectedUpdatedAt:updatedAt});setMethod(result.installment.payment_method||paymentMethod);onSaved?.(result.installment);setEditing(false);setForm(null);if(!onSaved)window.location.reload();}
  catch(e:any){setError(e?.message||'Falha ao salvar.');}finally{setBusy(false);locked.current=false;}
 }
 async function remove(){if(locked.current||!window.confirm('Excluir esta cobrança do ADV-OS? Esta ação não cancela a cobrança no Asaas.'))return;locked.current=true;setBusy(true);setError('');try{await request({action:'delete'});onDeleted?.();if(!onDeleted)window.location.reload();}catch(e:any){setError(e?.message||'Falha ao excluir.');}finally{setBusy(false);locked.current=false;}}
 function change<K extends keyof Details>(key:K,value:Details[K]){setForm(v=>{if(!v)return v;const next={...v,[key]:value};if(key==='dueDate'&&!isAsaas)next.status=financialStatus(next.status,next.dueDate,v.status);return next;});}
 let breakdown:ReturnType<typeof chargeBreakdown>|null=null;try{if(form)breakdown=chargeBreakdown({...form,amount:form.amount,due_date:form.dueDate,paid_at:form.paidAt,provider:form.provider,external_id:form.externalId});}catch{}
 const statusOptions=[['pendente','Aguardando pagamento'],['atrasado','Em atraso'],['pago','Pagamento recebido'],['cancelado','Cancelado']];
 return <>
 <div className={compact?'flex items-center gap-1.5':'space-y-1.5'}>
 <button type="button" className={compact?'grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100':'btn btn-secondary'} onClick={()=>void openEditor()} disabled={busy} title="Editar cobrança" aria-label="Editar cobrança"><Pencil size={14}/>{!compact&&<span>Editar cobrança</span>}</button>
 <select aria-label="Forma de pagamento" className={compact?'input compact-input !h-8 !min-h-0 min-w-[130px] !py-1 text-[11px]':'input compact-input'} value={method} disabled={busy||isAsaas} onChange={e=>void saveMethod(e.target.value)}>{PAYMENT_METHOD_OPTIONS.map(([v,l])=><option key={v||'none'} value={v}>{l}</option>)}</select>
 <button type="button" className={compact?'grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-red-200 text-red-700 hover:bg-red-50':'btn btn-ghost !border-red-200 !text-red-700'} onClick={()=>void remove()} disabled={busy} title="Excluir cobrança" aria-label="Excluir cobrança"><Trash2 size={14}/>{!compact&&<span>Excluir cobrança</span>}</button>
 {error&&!editing&&<span role="alert" className="text-xs text-red-700">{error}</span>}
 </div>
 {editing&&createPortal(<div className="fixed inset-0 z-[12000] flex items-center justify-center bg-slate-950/45 p-3 backdrop-blur-sm" onMouseDown={e=>{if(e.target===e.currentTarget)closeEditor()}}>
 <form role="dialog" aria-modal="true" aria-label="Editar cobrança" onSubmit={saveDetails} className="finance-edit-dialog w-full max-w-xl rounded-2xl border border-white/70 bg-white shadow-2xl">
 <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><h3 className="text-base font-black text-slate-950">Editar cobrança</h3><button type="button" onClick={closeEditor} disabled={busy} className="grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-100" aria-label="Fechar"><X size={17}/></button></div>
 {loading&&<p className="p-5 text-sm" role="status">Carregando cobrança…</p>}
 {form&&<div className="grid gap-3 p-5 sm:grid-cols-2">
 <label className="sm:col-span-2"><span className="label mb-1 block">Cliente</span><input className="input compact-input w-full bg-slate-50" value={form.clientName} readOnly/></label>
 <label className="sm:col-span-2"><span className="label mb-1 block">Descrição / parcela</span><input autoFocus className="input compact-input w-full" maxLength={500} required value={form.description} onChange={e=>change('description',e.target.value)}/></label>
 {form.installmentLabel&&<label><span className="label mb-1 block">Parcela vinculada</span><input className="input compact-input w-full bg-slate-50" value={form.installmentLabel} readOnly/></label>}
 <label><span className="label mb-1 block">Valor (R$)</span><input className="input compact-input w-full" type="number" min={isAsaas?'0.01':'0'} step="0.01" required value={form.amount} onChange={e=>change('amount',e.target.value)}/></label>
 <label><span className="label mb-1 block">Vencimento</span><AppleDateField className="input compact-input w-full" type="date" required={isAsaas} value={form.dueDate} onValueChange={value => change('dueDate',value)}/></label>
 <label><span className="label mb-1 block">Status {isAsaas?'(Asaas)':''}</span><select className="input compact-input w-full" disabled={isAsaas} value={form.status} onChange={e=>change('status',e.target.value)}>{!statusOptions.some(([v])=>v===form.status)&&<option value={form.status}>{form.status}</option>}{statusOptions.map(([v,l])=><option key={v} value={v} disabled={!allowedFinancialStatus(v,form.dueDate,form.status)}>{l}</option>)}</select></label>
 <label><span className="label mb-1 block">Forma de pagamento</span><select className="input compact-input w-full" value={form.paymentMethod} onChange={e=>change('paymentMethod',e.target.value)}>{PAYMENT_METHOD_OPTIONS.filter(([v])=>!isAsaas||['','pix','boleto','cartao_credito','cliente_escolhe'].includes(v)).map(([v,l])=><option key={v||'none'} value={v}>{l}</option>)}</select></label>
 {(form.status==='pago'||form.paidAt)&&<label><span className="label mb-1 block">Data do pagamento</span><AppleDateField className="input compact-input w-full" type="date" readOnly={isAsaas} value={form.paidAt} onValueChange={value => change('paidAt',value)}/></label>}
 <label><span className="label mb-1 block">Juros ao mês (%)</span><input className="input compact-input w-full" type="number" min="0" max="100" step="0.01" placeholder="Sem juros" value={form.late_interest_monthly_pct} onChange={e=>change('late_interest_monthly_pct',e.target.value)}/></label>
 <label><span className="label mb-1 block">Multa por atraso</span><select className="input compact-input w-full" value={form.late_fine_type} onChange={e=>{change('late_fine_type',e.target.value);change('late_fine_value','')}}><option value="">Sem multa</option><option value="percent">Percentual (%)</option><option value="fixed">Valor fixo (R$)</option></select></label>
 {form.late_fine_type&&<label><span className="label mb-1 block">Multa ({form.late_fine_type==='percent'?'%':'R$'})</span><input className="input compact-input w-full" type="number" min="0" max={form.late_fine_type==='percent'?100:9999999999.99} step="0.01" required value={form.late_fine_value} onChange={e=>change('late_fine_value',e.target.value)}/></label>}
 {breakdown&&!isAsaas&&breakdown.total>breakdown.principal&&<div className="sm:col-span-2 rounded-lg bg-slate-50 p-3 text-xs">Juros: {breakdown.interest.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} · Multa: {breakdown.fine.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} · <b>Valor atualizado: {breakdown.total.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</b></div>}
 {isAsaas&&<p className="sm:col-span-2 text-xs text-slate-500">O status e o cálculo dos encargos são controlados pelo Asaas.</p>}
 </div>}
 {error&&<p role="alert" className="px-5 pb-3 text-xs font-bold text-red-700">{error}</p>}
 <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3"><button type="button" className="btn btn-secondary" onClick={closeEditor} disabled={busy}>Cancelar</button>{!loading&&!form?<button type="button" className="btn btn-primary" onClick={()=>void openEditor()}>Tentar novamente</button>:<button type="submit" className="btn btn-primary" disabled={busy||loading||!form||!breakdown}><Save size={14}/>{busy?'Salvando...':'Salvar'}</button>}</div>
 </form></div>,document.body)}
 </>;
}
