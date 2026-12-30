'use client';
import { AppleDateField } from '@/components/AppleDateField';
import { useEffect,useRef,useState } from 'react';
import { CalendarClock, X, Pencil, Trash2 } from 'lucide-react';
import { SCHEDULE_STATES } from '@/lib/whatsappScheduling';
import { bodyParameterKeys } from '@/lib/metaTemplateValidation';
type Template={id:string;name:string;body:string;active?:boolean;meta_template_name?:string|null;meta_template_language?:string|null};
function brazilDateTime(value:string){
  const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value));
  const get=(type:string)=>parts.find(part=>part.type===type)?.value||'';
  return get('year')+'-'+get('month')+'-'+get('day')+'T'+get('hour')+':'+get('minute');
}
export function WhatsappSchedulePanel({conversationId,closed,templates,draft,onClose}:{conversationId:string;closed:boolean;templates:Template[];draft:string;onClose:()=>void}){
  const [jobs,setJobs]=useState<any[]>([]),[ready,setReady]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [editing,setEditing]=useState(''),[mode,setMode]=useState('text'),[body,setBody]=useState(draft),[date,setDate]=useState(''),[templateId,setTemplateId]=useState(''),[params,setParams]=useState<string[]>([]),[optIn,setOptIn]=useState(false);
  const requestId=useRef(''),active=useRef(true);
  const official=templates.filter(t=>t.meta_template_name&&t.active!==false);
  const selected=official.find(t=>t.id===templateId);
  let keys:string[]=[];try{if(selected)keys=bodyParameterKeys(selected.body);}catch{}
  async function refresh(){
    try{
      const response=await fetch('/api/whatsapp/scheduled?'+new URLSearchParams({conversationId}),{cache:'no-store'});
      const result=await response.json();if(!response.ok||!result.ok)throw new Error(result.error||'Não foi possível carregar agendamentos.');
      if(active.current){setJobs(result.jobs||[]);setReady(Boolean(result.ready));}
    }catch(e:any){if(active.current){setReady(false);setError(e.message||'Falha ao carregar.');}}
    finally{if(active.current)setLoading(false);}
  }
  useEffect(()=>{active.current=true;void refresh();const timer=window.setInterval(refresh,15000);return()=>{active.current=false;window.clearInterval(timer);};},[conversationId]);
  function reset(){requestId.current='';setEditing('');setDate('');setMode('text');setBody('');setTemplateId('');setParams([]);setOptIn(false);}
  function edit(job:any){
    requestId.current='';setEditing(job.id);setDate(brazilDateTime(job.scheduled_for));setMode(job.mode);setBody(job.body||'');setTemplateId(official.find(t=>t.meta_template_name===job.template_name&&(t.meta_template_language||'pt_BR')===job.template_language)?.id||'');setParams(job.template_parameters||[]);setOptIn(false);setError('');
  }
  async function save(action:'create'|'edit'|'cancel',id?:string){
    if(busy)return;
    if(action==='cancel'&&!window.confirm('Cancelar este agendamento?'))return;
    if(action!=='cancel'&&(!date||!optIn)){setError('Informe a data e confirme a autorização do contato.');return;}
    setBusy(true);setError('');
    try{
      if(action==='create'&&!requestId.current)requestId.current=crypto.randomUUID();
      const response=await fetch('/api/whatsapp/scheduled',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,id,conversationId,requestId:requestId.current,mode,body,scheduledFor:date?date+':00-03:00':null,templateId,parameters:params,optIn})});
      const result=await response.json();if(!response.ok||!result.ok)throw new Error(result.error||'Não foi possível salvar.');
      if(action!=='cancel'||editing===id)reset();
      await refresh();
    }catch(e:any){setError(e.message||'Falha ao salvar.');await refresh();}
    finally{setBusy(false);}
  }
  return <div className="absolute inset-0 z-50 flex justify-end bg-black/20" onClick={onClose}>
    <section role="dialog" aria-label="Agendamentos" onClick={e=>e.stopPropagation()} className="h-full w-full max-w-[440px] overflow-y-auto border-l border-slate-200 bg-white p-4 text-slate-800 shadow-xl sm:p-5">
      <header className="mb-4 flex items-center justify-between"><h2 className="flex items-center gap-2 text-sm font-bold"><CalendarClock size={18}/> Agendamentos</h2><button type="button" className="rounded-lg p-2 hover:bg-slate-100" aria-label="Fechar agendamentos" onClick={onClose}><X size={18}/></button></header>
      {loading?<p className="text-xs text-slate-500">Carregando…</p>:!ready&&<p role="status" className="mb-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">Agendador indisponível. Nenhum novo envio será registrado.</p>}
      {!closed&&<form className="space-y-3 border-b border-slate-200 pb-4" onSubmit={e=>{e.preventDefault();void save(editing?'edit':'create',editing||undefined);}}>
        <div className="flex gap-2"><button type="button" onClick={()=>setMode('text')} className={'rounded-lg px-3 py-2 text-xs '+(mode==='text'?'bg-[#075e54] text-white':'bg-slate-100')}>Texto</button><button type="button" onClick={()=>setMode('template')} className={'rounded-lg px-3 py-2 text-xs '+(mode==='template'?'bg-[#075e54] text-white':'bg-slate-100')}>Modelo oficial</button></div>
        {mode==='text'?<><textarea aria-label="Texto da mensagem agendada" className="input min-h-28 w-full text-sm" maxLength={4096} required value={body} onChange={e=>setBody(e.target.value)} placeholder="Mensagem"/><p className="text-xs text-slate-500">O texto só será enviado se a janela de 24 horas estiver aberta no horário agendado.</p></>:<>
          <select aria-label="Modelo oficial" className="input w-full text-sm" required value={templateId} onChange={e=>{setTemplateId(e.target.value);setParams([]);}}><option value="">Selecione o modelo</option>{official.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
          {selected&&<div className="whitespace-pre-wrap rounded-lg bg-slate-50 p-2 text-xs">{selected.body}</div>}
          {keys.map((key,index)=><label key={key} className="block text-xs">Variável {key}<input required className="input mt-1 w-full" value={params[index]||''} onChange={e=>setParams(old=>keys.map((_,i)=>i===index?e.target.value:old[i]||''))}/></label>)}
        </>}
        <label className="block text-xs font-medium">Data e hora (Brasília)<AppleDateField type="datetime-local" required className="input mt-1 w-full text-sm" value={date} min={brazilDateTime(new Date().toISOString())} onValueChange={value => setDate(value)}/></label>
        <label className="flex items-start gap-2 text-xs"><input type="checkbox" required checked={optIn} onChange={e=>setOptIn(e.target.checked)}/> O contato autorizou o recebimento desta mensagem.</label>
        <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy||!ready||!optIn} className="rounded-lg bg-[#075e54] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40">{editing?'Salvar alterações':'Agendar'}</button>{editing&&<button type="button" onClick={reset} className="rounded-lg bg-slate-100 px-3 py-2 text-xs">Descartar edição</button>}</div>
      </form>}
      {error&&<p role="alert" className="my-3 rounded-lg bg-red-50 p-2 text-xs text-red-800">{error}</p>}
      <div className="mt-4 space-y-2">{!loading&&!jobs.length&&<p className="text-xs text-slate-500">Nenhuma mensagem agendada.</p>}{jobs.map(job=><article key={job.id} className="rounded-xl border border-slate-200 p-3 text-xs">
        <div className="flex items-center justify-between gap-2"><b>{new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(job.scheduled_for))}</b><span className="rounded bg-slate-100 px-2 py-1">{SCHEDULE_STATES[job.state]||job.state}</span></div>
        <p className="mt-2 whitespace-pre-wrap break-words">{job.body}</p>{job.error_message&&<p className="mt-2 text-red-700">{job.error_message}</p>}
        {job.editable&&<div className="mt-2 flex gap-2">{!closed&&<button type="button" disabled={busy} onClick={()=>edit(job)} className="flex items-center gap-1 rounded p-1.5 hover:bg-slate-100"><Pencil size={13}/> Editar</button>}<button type="button" disabled={busy} onClick={()=>void save('cancel',job.id)} className="flex items-center gap-1 rounded p-1.5 text-red-700 hover:bg-red-50"><Trash2 size={13}/> Cancelar</button></div>}
      </article>)}</div>
    </section>
  </div>;
}
