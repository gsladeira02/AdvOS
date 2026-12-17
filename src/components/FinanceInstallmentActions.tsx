'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { Pencil, Save, Trash2, X } from 'lucide-react';
import { PAYMENT_METHOD_OPTIONS } from '@/lib/finance';
type ClientOption = { id: string; name: string };
export function FinanceInstallmentActions({ installmentId, paymentMethod, billingType, description='', amount=0, dueDate='', status='pendente', paidAt='', clientId='', clients=[], onUpdated, onSaved, onDeleted, compact=false }: {
 installmentId:string; paymentMethod?:string|null; billingType?:string|null; description?:string; amount?:number; dueDate?:string|null; status?:string; paidAt?:string|null; clientId?:string; clients?:ClientOption[]; onUpdated?:(v:string)=>void; onSaved?:(v:any)=>void; onDeleted?:()=>void; compact?:boolean;
}) {
 const inferred=paymentMethod||(String(billingType||'').toUpperCase()==='PIX'?'pix':String(billingType||'').toUpperCase()==='BOLETO'?'boleto':String(billingType||'').toUpperCase()==='CREDIT_CARD'?'cartao_credito':String(billingType||'').toUpperCase()==='UNDEFINED'?'cliente_escolhe':'');
 const [method,setMethod]=useState(inferred),[busy,setBusy]=useState(false),[error,setError]=useState(''),[editing,setEditing]=useState(false);
 const [form,setForm]=useState({description,amount:String(amount||0),dueDate:dueDate||'',status,paidAt:paidAt||'',clientId,paymentMethod:inferred});
 useEffect(()=>{setMethod(inferred);setForm({description,amount:String(amount||0),dueDate:dueDate||'',status,paidAt:paidAt||'',clientId,paymentMethod:inferred});},[inferred,description,amount,dueDate,status,paidAt,clientId]);
 async function request(payload:any){const response=await fetch('/api/finance/installment',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({installmentId,...payload})});const result=await response.json().catch(()=>({}));if(!response.ok||!result?.ok)throw new Error(result?.error||'Não foi possível salvar a cobrança.');return result;}
 async function saveMethod(next:string){const prev=method;setMethod(next);setBusy(true);setError('');try{await request({action:'update',paymentMethod:next});onUpdated?.(next);}catch(e:any){setMethod(prev);setError(e?.message||'Falha ao salvar.');}finally{setBusy(false);}}
 async function saveDetails(e:FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError('');try{const result=await request({action:'edit',...form});onSaved?.(result.installment);setEditing(false);}catch(e:any){setError(e?.message||'Falha ao salvar.');}finally{setBusy(false);}}
 async function remove(){if(busy||!window.confirm('Excluir esta cobrança? Ela será removida do Financeiro e da ficha do cliente. Esta ação não cancela automaticamente uma cobrança já criada no Asaas.'))return;setBusy(true);setError('');try{await request({action:'delete'});onDeleted?.();if(!onDeleted)window.location.reload();}catch(e:any){setError(e?.message||'Falha ao excluir.');}finally{setBusy(false);}}
 return <>
 <div className={compact?'flex items-center gap-1.5':'space-y-1.5'}>
 <button type="button" className={compact?'grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100':'btn btn-secondary'} onClick={()=>{setError('');setEditing(true);}} disabled={busy} title="Editar cobrança" aria-label="Editar cobrança"><Pencil size={14}/>{!compact&&<span>Editar cobrança</span>}</button>
 <select className={compact?'input compact-input !h-8 !min-h-0 min-w-[130px] !py-1 text-[11px]':'input compact-input'} value={method} disabled={busy} onChange={e=>void saveMethod(e.target.value)} title="Forma de pagamento">{PAYMENT_METHOD_OPTIONS.map(([v,l])=><option key={v||'none'} value={v}>{l}</option>)}</select>
 <button type="button" className={compact?'grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-red-200 text-red-700 hover:bg-red-50':'btn btn-ghost !border-red-200 !text-red-700'} onClick={()=>void remove()} disabled={busy} title="Excluir cobrança"><Trash2 size={14}/>{!compact&&<span>Excluir cobrança</span>}</button>
 {error&&!editing&&<span className="text-[10px] font-bold text-red-700">{error}</span>}
 </div>
 {editing&&<div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/45 p-3 backdrop-blur-sm" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)setEditing(false);}}>
 <form onSubmit={saveDetails} className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/70 bg-white shadow-2xl">
 <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><div><h3 className="text-base font-black text-slate-950">Editar cobrança</h3><p className="mt-0.5 text-xs text-slate-500">Altere os dados financeiros e salve.</p></div><button type="button" onClick={()=>setEditing(false)} disabled={busy} className="grid h-8 w-8 place-items-center rounded-full text-slate-500 hover:bg-slate-100" aria-label="Fechar"><X size={17}/></button></div>
 <div className="grid gap-3 p-5 sm:grid-cols-2">
 <label className="sm:col-span-2"><span className="label mb-1 block">Cliente</span><select className="input compact-input w-full" value={form.clientId} onChange={e=>setForm(v=>({...v,clientId:e.target.value}))}><option value="">Sem cliente vinculado</option>{clients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 <label className="sm:col-span-2"><span className="label mb-1 block">Descrição / parcela</span><input className="input compact-input w-full" maxLength={500} required value={form.description} onChange={e=>setForm(v=>({...v,description:e.target.value}))}/></label>
 <label><span className="label mb-1 block">Valor (R$)</span><input className="input compact-input w-full" type="number" min="0" step="0.01" required value={form.amount} onChange={e=>setForm(v=>({...v,amount:e.target.value}))}/></label>
 <label><span className="label mb-1 block">Vencimento</span><input className="input compact-input w-full" type="date" value={form.dueDate} onChange={e=>setForm(v=>({...v,dueDate:e.target.value}))}/></label>
 <label><span className="label mb-1 block">Status</span><select className="input compact-input w-full" value={form.status} onChange={e=>setForm(v=>({...v,status:e.target.value}))}><option value="pendente">Aguardando pagamento</option><option value="atrasado">Em atraso</option><option value="pago">Pagamento recebido</option></select></label>
 <label><span className="label mb-1 block">Forma de pagamento</span><select className="input compact-input w-full" value={form.paymentMethod} onChange={e=>setForm(v=>({...v,paymentMethod:e.target.value}))}>{PAYMENT_METHOD_OPTIONS.map(([v,l])=><option key={v||'none'} value={v}>{l}</option>)}</select></label>
 {form.status==='pago'&&<label><span className="label mb-1 block">Data do pagamento</span><input className="input compact-input w-full" type="date" value={form.paidAt} onChange={e=>setForm(v=>({...v,paidAt:e.target.value}))}/></label>}
 <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-900">A edição atualiza o cadastro no Adv-OS. Se a cobrança foi criada no Asaas, os dados externos não são alterados automaticamente.</div>
 {error&&<p className="sm:col-span-2 text-xs font-bold text-red-700">{error}</p>}
 </div><div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3"><button type="button" className="btn btn-secondary" onClick={()=>setEditing(false)} disabled={busy}>Cancelar</button><button type="submit" className="btn btn-primary" disabled={busy}><Save size={14}/>{busy?'Salvando...':'Salvar alterações'}</button></div>
 </form></div>}
 </>;
}