'use client';
import { AppleDateField } from '@/components/AppleDateField';
import {useEffect,useRef,useState} from 'react';
import {Link2, X, BellPlus, Unlink} from 'lucide-react';
const money=(value:any)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value||0));
const dateLabel=(value:any)=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}/.test(value)?value.slice(0,10).split('-').reverse().join('/'):'—';
type Entry={id:string;kind:string;label:string;detail:string};
export function WhatsappClientPanel({conversationId,messageId,onClose}:{conversationId:string;messageId:string;onClose:()=>void}){
  const [data,setData]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[due,setDue]=useState(''),[note,setNote]=useState(''),[selection,setSelection]=useState('');
  const requestId=useRef('');
  const active=useRef(true);
  async function refresh(){
    try{
      const response=await fetch('/api/whatsapp/client-panel?'+new URLSearchParams({conversationId,messageId}),{cache:'no-store'});
      const result=await response.json();if(!response.ok||!result.ok)throw new Error(result.error||'Falha ao carregar.');
      if(active.current)setData(result);
    }catch(e:any){if(active.current)setError(e.message||'Falha ao carregar.');}
  }
  useEffect(()=>{active.current=true;setData(null);setError('');void refresh();return()=>{active.current=false;};},[conversationId,messageId]);
  const entries:Entry[]=[
    ...(data?.charges||[]).map((row:any)=>({id:row.id,kind:'installment',label:row.financial_contracts?.description||'Cobrança',detail:money(row.amount)+' · '+dateLabel(row.due_date)+' · '+(row.status||'—')})),
    ...(data?.contracts||[]).map((row:any)=>({id:row.id,kind:'financial_contract',label:row.description,detail:money(row.total_amount)+' · '+(row.status||'—')})),
    ...(data?.generated||[]).map((row:any)=>({id:row.id,kind:'generated_contract',label:row.document_type,detail:dateLabel(row.contract_date)+' · '+money(row.total_amount)})),
    ...(data?.cases||[]).map((row:any)=>({id:row.id,kind:'case',label:row.case_number||row.action_type||'Processo',detail:[row.phase,row.status].filter(Boolean).join(' · ')}))
  ];
  const groups=[['installment','Cobranças'],['financial_contract','Contratos financeiros'],['generated_contract','Contratos gerados'],['case','Processos']];
  async function mutate(action:string,entry?:{kind:string;id:string}){
    if(busy)return;setBusy(true);setError('');
    try{
      if(action==='reminder'&&!requestId.current)requestId.current=crypto.randomUUID();
      const response=await fetch('/api/whatsapp/client-panel',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,conversationId,messageId,kind:entry?.kind,targetId:entry?.id,dueDate:due,description:note,requestId:requestId.current})});
      const result=await response.json();if(!response.ok||!result.ok)throw new Error(result.error||'Falha ao salvar.');
      if(action==='reminder'){setDue('');setNote('');requestId.current='';}
      setSelection('');await refresh();
    }catch(e:any){setError(e.message||'Falha ao salvar.');await refresh();}
    finally{setBusy(false);}
  }
  return <div className="absolute inset-0 z-50 flex justify-end bg-black/20" onClick={onClose}>
    <section role="dialog" aria-label={messageId?'Vincular mensagem':'Dados do cliente'} className="h-full w-full max-w-[420px] overflow-y-auto border-l border-slate-200 bg-white p-4 text-slate-800 shadow-xl" onClick={e=>e.stopPropagation()}>
      <header className="mb-4 flex items-center justify-between"><h2 className="text-sm font-bold">{messageId?'Vincular mensagem':'Cliente e atendimento'}</h2><button type="button" aria-label="Fechar painel do cliente" onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100"><X size={18}/></button></header>
      {error&&<p role="alert" className="mb-3 rounded-lg bg-red-50 p-2 text-xs text-red-800">{error}</p>}
      {!data&&!error&&<p className="text-xs text-slate-500">Carregando…</p>}
      {data&&<>
        {data.client?<div className="mb-3 rounded-xl border border-slate-200 p-3 text-xs"><b className="block text-sm">{data.client.name}</b><dl className="mt-2 space-y-1">{[['Documento',data.client.doc],['Telefone',data.client.whatsapp||data.client.phone],['E-mail',data.client.email],['Endereço',data.client.address]].filter(([,value])=>value).map(([label,value])=><div key={label} className="flex justify-between gap-2"><dt className="shrink-0 text-slate-500">{label}</dt><dd className="break-words text-right">{value}</dd></div>)}</dl></div>:<p className="mb-2 text-xs text-slate-500">Contato ainda não vinculado a um cliente.</p>}
        {messageId&&data.client&&<div className="mb-4 space-y-2 rounded-xl border border-slate-200 p-3 text-xs">
          <b>Vínculos desta mensagem</b>
          {(data.links||[]).map((link:any)=>{const item=entries.find(entry=>entry.id===link.target_id&&entry.kind===link.target_kind);return <div key={link.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 p-2"><span className="min-w-0 break-words">{item?item.label+' · '+item.detail:'Registro vinculado (fora da lista atual)'}</span><button type="button" className="shrink-0 rounded p-1 hover:bg-slate-200" aria-label="Remover vínculo" disabled={busy} onClick={()=>void mutate('unlink',{kind:link.target_kind,id:link.target_id})}><Unlink size={15}/></button></div>;})}
          <select aria-label="Registro para vincular" value={selection} onChange={e=>setSelection(e.target.value)} className="input w-full text-xs"><option value="">Selecionar registro</option>{groups.map(([kind,label])=><optgroup key={kind} label={label}>{entries.filter(entry=>entry.kind===kind&&!(data.links||[]).some((link:any)=>link.target_kind===kind&&link.target_id===entry.id)).map(entry=><option key={entry.id} value={entry.kind+':'+entry.id}>{entry.label} — {entry.detail}</option>)}</optgroup>)}</select>
          <button type="button" disabled={!selection||busy} onClick={()=>{const [kind,id]=selection.split(':');void mutate('link',{kind,id});}} className="flex items-center gap-2 rounded-lg bg-[#075e54] px-3 py-2 font-semibold text-white disabled:opacity-40"><Link2 size={14}/> Vincular</button>
        </div>}
        {data.client&&groups.map(([kind,label])=>{const items=entries.filter(entry=>entry.kind===kind);return <details key={kind} className="mb-2 rounded-xl border border-slate-200 p-3 text-xs" open={kind==='installment'}><summary className="cursor-pointer font-semibold">{label} ({items.length}{items.length===100?'+':''})</summary>{items.length?items.map(entry=><div key={entry.id} className="border-t border-slate-100 py-2"><b className="block break-words">{entry.label}</b><span className="text-slate-500">{entry.detail}</span></div>):<p className="mt-2 text-slate-500">Nenhum registro.</p>}</details>;})}
        <form className="mt-4 space-y-2 rounded-xl border border-slate-200 p-3 text-xs" onSubmit={e=>{e.preventDefault();void mutate('reminder');}}>
          <h3 className="flex items-center gap-2 font-semibold"><BellPlus size={15}/> Lembrete de retorno</h3>
          <label className="block">Data<AppleDateField type="date" className="input mt-1 w-full" value={due} onValueChange={value => setDue(value)} required/></label>
          <textarea aria-label="Nota do lembrete" className="input w-full" placeholder="Nota opcional" maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/>
          <button type="submit" className="rounded-lg bg-[#075e54] px-3 py-2 text-white disabled:opacity-40" disabled={busy||!due}>Criar tarefa</button>
          {(data.reminders||[]).map((item:any)=><div className="border-t border-slate-100 pt-2" key={item.id}><b>{dateLabel(item.due_date)} · {item.status}</b><p>{item.description||item.title}</p><span className="text-slate-500">{item.responsible}</span></div>)}
        </form>
      </>}
    </section>
  </div>;
}
