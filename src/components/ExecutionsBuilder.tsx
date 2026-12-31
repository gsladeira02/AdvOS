'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { unzipSync, zipSync } from 'fflate';
import { DollarSign, RotateCw } from 'lucide-react';
import { ExecutionReceiptDialog } from '@/components/ExecutionReceiptDialog';
import { calculateExecution, isOverdueCollectible, missingExecutionFields, extractClientComarca, formatReal, formatBRDate, pendingExecutionClients, sortExecutionHistory, executionReceiptBalance, type ExecutionReceipt, type ExecutionClient, type ExecutionInstallment, type ExecutionRecord, type ExecutionHistorySortKey, type ExecutionHistorySortDir } from '@/lib/executionShared';

const normalizeName=(value:string)=>value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
function displayDate(value:string|null) {
  if(!value)return '—';
  return new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(value));
}
function saveZip(files:Record<string,Uint8Array>, filename:string) {
  const finalZip=zipSync(files,{level:6});
  const blob=new Blob([finalZip],{type:'application/zip'});
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export function ExecutionsBuilder({clients, installments, history, receipts, clientOptions, today, withoutOverdueCount}: {
  clients: ExecutionClient[]; installments: ExecutionInstallment[]; history: ExecutionRecord[]; receipts:ExecutionReceipt[];
  clientOptions:{id:string;name:string}[]; today:string; withoutOverdueCount:number;
}) {
  const router=useRouter();
  const [view,setView]=useState<'pending'|'history'>('pending');
  const [records,setRecords]=useState(history);
  const [receiptRows,setReceiptRows]=useState(receipts);
  const [receiptRecordId,setReceiptRecordId]=useState<string|null>(null);
  useEffect(()=>setReceiptRows(receipts),[receipts]);
  const [recent,setRecent]=useState<string[]>([]);
  const [regenerating,setRegenerating]=useState<string[]>([]);
  const [historySearch,setHistorySearch]=useState('');
  const [statusFilter,setStatusFilter]=useState<'all'|'pending'|'protocolled'>('all');
  const [historySortKey,setHistorySortKey]=useState<ExecutionHistorySortKey>('generated');
  const [historySortDir,setHistorySortDir]=useState<ExecutionHistorySortDir>('desc');
  const [historyMessage,setHistoryMessage]=useState('');
  const [updating,setUpdating]=useState<string[]>([]);
  const [manualOpen,setManualOpen]=useState(false);
  const [manualSearch,setManualSearch]=useState('');
  const [manualSelected,setManualSelected]=useState<string[]>([]);
  const [manualBusy,setManualBusy]=useState(false);
  useEffect(()=>{
    setRecords(history);
    const known=new Set(history.map(r=>r.client_id));
    setRecent(ids=>ids.filter(id=>!known.has(id)));
  },[history]);
  const [selected,setSelected] = useState<string[]>([]);
  const [search,setSearch] = useState('');
  const [globalFine,setGlobalFine] = useState('1200.00');
  const [confirmed,setConfirmed] = useState(false);
  const [accelerationConfirmed,setAccelerationConfirmed] = useState(false);
  const [busy,setBusy] = useState(false);
  const [progress,setProgress] = useState(0);
  const [progressLabel,setProgressLabel] = useState('');
  const [message,setMessage] = useState('');
  const rowsByClient=useMemo(()=>{
    const map = new Map<string,ExecutionInstallment[]>();
    for(const row of installments) map.set(row.client_id,[...(map.get(row.client_id)||[]),row]);
    return map;
  },[installments]);
  const pendingClients=useMemo(()=>pendingExecutionClients(clients,[...records,...recent.map(client_id=>({client_id}))]),[clients,records,recent]);
  const workingClients=useMemo(()=>[...clients.filter(c=>regenerating.includes(c.id)),...pendingClients.filter(c=>!regenerating.includes(c.id))],[clients,pendingClients,regenerating]);
  const readyClients=useMemo(()=>workingClients.filter(c=>missingExecutionFields(c).length===0),[workingClients]);
  const normalizedSearch=normalizeName(search);
  const visibleClients=useMemo(()=>!normalizedSearch?workingClients:workingClients.filter(c=>normalizeName(c.name).includes(normalizedSearch)),[workingClients,normalizedSearch]);
  const manualOptions=useMemo(()=>{
    const known=new Set([...records.map(r=>r.client_id),...recent]);
    const query=normalizeName(manualSearch);
    return clientOptions.filter(c=>!known.has(c.id)&&(!query||normalizeName(c.name).includes(query)));
  },[records,recent,clientOptions,manualSearch]);
  const recordNames=useMemo(()=>new Map(clientOptions.map(c=>[c.id,c.name])),[clientOptions]);
  const receiptGroups=useMemo(()=>{
    const groups=new Map<string,ExecutionReceipt[]>();
    for(const row of receiptRows)groups.set(row.execution_record_id,[...(groups.get(row.execution_record_id)||[]),row]);
    return groups;
  },[receiptRows]);
  const receivedByRecord=useMemo(()=>{
    const totals=new Map<string,number>();
    for(const row of receiptRows)totals.set(row.execution_record_id,(totals.get(row.execution_record_id)||0)+Number(row.amount_cents));
    return totals;
  },[receiptRows]);
  const receiptRecord=records.find(row=>row.id===receiptRecordId);
  function receiptSaved(row:ExecutionReceipt){
    setReceiptRows(current=>current.some(item=>item.id===row.id)?current:([...current,row]));
  }
  const visibleHistory=useMemo(()=>{
    const nameFor=(row:ExecutionRecord)=>recordNames.get(row.client_id||'')||row.client_name;
    return sortExecutionHistory(records.filter(row=>
      (!historySearch||normalizeName(nameFor(row)).includes(normalizeName(historySearch)))
      && (statusFilter==='all'||(statusFilter==='protocolled')===!!row.protocolled_at)
    ),historySortKey,historySortDir,nameFor,row=>receivedByRecord.get(row.id)||0);
  },[records,recordNames,historySearch,statusFilter,historySortKey,historySortDir,receivedByRecord]);
  function toggleHistorySort(key:ExecutionHistorySortKey) {
    if(historySortKey===key){setHistorySortDir(dir=>dir==='asc'?'desc':'asc');return;}
    setHistorySortKey(key);
    setHistorySortDir(key==='client'||key==='comarca'?'asc':'desc');
  }
  function historyHeader(label:string,key:ExecutionHistorySortKey) {
    const active=historySortKey===key;
    return <th aria-sort={active?(historySortDir==='asc'?'ascending':'descending'):'none'}>
      <button type="button" className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-left font-black uppercase tracking-wide"
        title={'Ordenar por '+label.toLowerCase()} onClick={()=>toggleHistorySort(key)}>
        <span>{label}</span><span aria-hidden="true" className="text-[12px] leading-none">{active?(historySortDir==='asc'?'↑':'↓'):'↕'}</span>
      </button>
    </th>;
  }
  const visibleReadyClients=visibleClients.filter(c=>missingExecutionFields(c).length===0);
  const selectedClients=readyClients.filter(c=>selected.includes(c.id));
  const allVisibleReadySelected=visibleReadyClients.length>0&&visibleReadyClients.every(c=>selected.includes(c.id));
  const hasFuture=selectedClients.some(c=>(rowsByClient.get(c.id)||[]).some(x=>!!x.due_date && x.due_date>=today));
  const principalTotal=selectedClients.reduce((sum,c)=>{
    return sum+(rowsByClient.get(c.id)||[]).reduce((v,i)=>v+Math.round(Number(i.amount)*100),0);
  },0);
  const globalFineValue=Number(globalFine);
  const fineIsValid=globalFine.trim()!=='' && Number.isFinite(globalFineValue) &&
    globalFineValue>=0 && globalFineValue<=10000000 &&
    Math.abs(globalFineValue*100-Math.round(globalFineValue*100))<0.000001;
  const globalFineCents=fineIsValid?Math.round(globalFineValue*100):0;
  const selectedFineTotal=fineIsValid?selectedClients.length*globalFineCents:0;
  const toggle=(id:string)=>{
    if(!readyClients.some(c=>c.id===id))return;
    setSelected(s=>s.includes(id)?s.filter(x=>x!==id):[...s,id]);
  };

  function regenerate(id:string) {
    const client=clients.find(c=>c.id===id);
    if(!client||missingExecutionFields(client).length)return;
    setRegenerating([id]);setSelected([id]);setSearch('');setConfirmed(false);setAccelerationConfirmed(false);setMessage('');setView('pending');
  }

  async function saveProtocol(row:ExecutionRecord, checked:boolean) {
    if(updating.includes(row.id))return;
    setHistoryMessage('');setUpdating(ids=>[...ids,row.id]);
    setRecords(rows=>rows.map(r=>r.id===row.id?{...r,protocolled_at:checked?new Date().toISOString():null}:r));
    try {
      const response=await fetch('/api/executions/history',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:row.id,protocolled:checked})});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||'Não foi possível salvar o protocolo.');
      setRecords(rows=>rows.map(r=>r.id===row.id?{...r,protocolled_at:result.protocolled_at}:r));
    } catch(err:any) {
      setRecords(rows=>rows.map(r=>r.id===row.id?{...r,protocolled_at:row.protocolled_at}:r));
      setHistoryMessage(String(err?.message||err));
    } finally {setUpdating(ids=>ids.filter(id=>id!==row.id));}
  }

  async function registerEarlier() {
    if(!manualSelected.length||manualBusy)return;
    if(!window.confirm('Registrar '+manualSelected.length+' execução(ões) como já geradas? Nenhum documento será criado.'))return;
    setManualBusy(true);setHistoryMessage('');
    let completed=0;
    try{
      for(let index=0;index<manualSelected.length;index+=200){
        const ids=manualSelected.slice(index,index+200);
        const response=await fetch('/api/executions/history',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientIds:ids})});
        const result=await response.json();
        if(!response.ok)throw Error(result.error||'Não foi possível registrar as execuções.');
        completed+=Number(result.registered||0);
        setRecent(old=>Array.from(new Set([...old,...ids])));
        setManualSelected(old=>old.filter(id=>!ids.includes(id)));
      }
      setManualOpen(false);setHistoryMessage(completed+' execução(ões) registradas.');
    }catch(err:any){setHistoryMessage(String(err?.message||err));}
    finally{setManualBusy(false);router.refresh();}
  }

  async function download() {
    setMessage('');
    if (!selectedClients.length) return setMessage('Selecione ao menos um cliente.');
    if (!confirmed) return setMessage('Confira os encargos e confirme as condições contratuais.');
    if (hasFuture && !accelerationConfirmed) return setMessage('Confirme a existência de fundamento contratual para cobrar parcelas futuras.');
    if (!fineIsValid) return setMessage('Informe um valor válido de multa contratual (de R$ 0,00 a R$ 10.000.000,00).');
    const combined:Record<string,Uint8Array>={};
    let completed=0;
    try {
      const selections=selectedClients.map(c=>({clientId:c.id}));
      setBusy(true);setProgress(0);setProgressLabel('Preparando os documentos…');
      const batches=Array.from({length:Math.ceil(selections.length/10)},(_,i)=>selections.slice(i*10,(i+1)*10));
      for(let index=0;index<batches.length;index++){
        const response=await fetch('/api/executions/generate',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({selections:batches[index],additionalFineCents:globalFineCents,confirmed:true,accelerationConfirmed:hasFuture?accelerationConfirmed:false})});
        if(!response.ok){const x=await response.json().catch(()=>({}));throw Error(x.error||'Falha ao gerar documentos.');}
        const ids=batches[index].map(row=>row.clientId);
        const zipBytes=new Uint8Array(await response.arrayBuffer());
        const files=unzipSync(zipBytes);
        const firstClientIndex=index*10;
        const folder=selections.length>40
          ? 'Execucoes Judiciais/Pasta '+String(Math.floor(firstClientIndex/40)+1).padStart(2,'0')+'/'
          : '';
        for(const [path,data] of Object.entries(files)){
          const filename=path.split('/').pop()||path;
          let key=folder+filename;
          if(combined[key])key=folder+'Lote '+String(index+1).padStart(2,'0')+' - '+filename;
          combined[key]=data;
        }
        completed+=ids.length;
        setRecent(old=>Array.from(new Set([...old,...ids])));
        setSelected(old=>old.filter(id=>!ids.includes(id)));
        setRegenerating(old=>old.filter(id=>!ids.includes(id)));
        setProgress(Math.round(completed/selections.length*100));
        setProgressLabel('Gerados '+completed+' de '+selections.length+' clientes');
      }
      setProgressLabel('Compactando os arquivos…');
      saveZip(combined,'Execucoes Judiciais - '+today+'.zip');
      setProgress(100);setProgressLabel('Concluído');
      setMessage('Documentos gerados e registrados no histórico. Revise os arquivos antes do protocolo.');
      setConfirmed(false);setAccelerationConfirmed(false);
    }catch(err:any){
      if(completed>0){try{saveZip(combined,'Execucoes Judiciais - '+today+' - parcial.zip');}catch{}}
      setMessage((completed>0?completed+' execução(ões) concluídas; ZIP parcial preparado. ':'')+String(err?.message||err));setProgressLabel('');
    }finally{setBusy(false);router.refresh();}
  }

  return <div className="space-y-5">
    <section className="card flex flex-wrap gap-2 p-2" aria-label="Áreas de execução">
      <button type="button" className={'btn '+(view==='pending'?'btn-primary':'btn-secondary')} aria-pressed={view==='pending'} disabled={busy||manualBusy}
        onClick={()=>setView('pending')}>A gerar ({pendingClients.length})</button>
      <button type="button" className={'btn '+(view==='history'?'btn-primary':'btn-secondary')} aria-pressed={view==='history'} disabled={busy||manualBusy}
        onClick={()=>setView('history')}>Já geradas ({records.length})</button>
    </section>
    {view==='history'?<>
      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black">Execuções já geradas</h2>
            <p className="mt-1 text-xs text-slate-500">{records.filter(r=>!r.protocolled_at).length} a protocolar · {records.filter(r=>!!r.protocolled_at).length} protocoladas</p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={()=>setManualOpen(open=>!open)} disabled={manualBusy}>
            {manualOpen?'Fechar registro':'Registrar anteriores'}
          </button>
        </div>
        {manualOpen&&<div className="mt-4 space-y-3 rounded-xl border p-4">
          <label className="block text-sm font-semibold" htmlFor="manual-execution-search">Selecionar clientes já executados</label>
          <input id="manual-execution-search" className="input w-full" type="search" placeholder="Buscar cliente" value={manualSearch}
            onChange={e=>setManualSearch(e.target.value)}/>
          <div className="max-h-56 overflow-auto rounded-lg border">
            {manualOptions.map(c=><label key={c.id} className="flex items-center gap-3 border-b p-3 text-sm last:border-0">
              <input type="checkbox" checked={manualSelected.includes(c.id)} disabled={manualBusy}
                onChange={()=>setManualSelected(old=>old.includes(c.id)?old.filter(id=>id!==c.id):[...old,c.id])}/>{c.name}
            </label>)}
            {!manualOptions.length&&<p className="p-3 text-sm text-slate-500">Nenhum cliente disponível.</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-secondary text-xs" disabled={!manualOptions.length||manualBusy}
              onClick={()=>setManualSelected(ids=>Array.from(new Set([...ids,...manualOptions.map(c=>c.id)])))}>Selecionar resultados</button>
            <button type="button" className="btn btn-primary" disabled={!manualSelected.length||manualBusy} onClick={()=>void registerEarlier()}>
              {manualBusy?'Registrando…':'Registrar '+manualSelected.length+' selecionado(s)'}
            </button>
          </div>
        </div>}
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_200px]">
          <label className="block text-sm font-semibold">Buscar<input type="search" className="input mt-1 w-full" value={historySearch} onChange={e=>setHistorySearch(e.target.value)} placeholder="Nome do cliente"/></label>
          <label className="block text-sm font-semibold">Protocolo<select className="input mt-1 w-full" value={statusFilter} onChange={e=>setStatusFilter(e.target.value as 'all'|'pending'|'protocolled')}>
            <option value="all">Todos</option><option value="pending">A protocolar</option><option value="protocolled">Protocoladas</option>
          </select></label>
        </div>
        <div className="mt-3 grid items-end gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold">Ordenar por
            <select className="input mt-1 w-full" value={historySortKey} onChange={e=>{
              const key=e.target.value as ExecutionHistorySortKey;setHistorySortKey(key);
              setHistorySortDir(key==='client'||key==='comarca'?'asc':'desc');
            }}>
              <option value="client">Cliente</option><option value="comarca">Comarca</option><option value="generated">Data da geração</option>
              <option value="total">Valor da execução</option><option value="received">Recebido</option><option value="remaining">Falta receber</option><option value="protocol">Protocolo</option>
            </select>
          </label>
          <div><span className="block text-sm font-semibold mb-1">Ordem</span>
            <div className="finance-filter-order" role="group" aria-label="Ordem">
              <button type="button" className={historySortDir==='asc'?'is-active':''} aria-pressed={historySortDir==='asc'} onClick={()=>setHistorySortDir('asc')}>↑ Crescente</button>
              <button type="button" className={historySortDir==='desc'?'is-active':''} aria-pressed={historySortDir==='desc'} onClick={()=>setHistorySortDir('desc')}>↓ Decrescente</button>
            </div>
          </div>
        </div>
        {historyMessage&&<p className="mt-3 text-sm" role="status">{historyMessage}</p>}
        <div className="table-responsive mt-4">
          <table className="table min-w-[990px]">
            <thead><tr>{historyHeader("Cliente","client")}{historyHeader("Comarca","comarca")}{historyHeader("Última geração","generated")}{historyHeader("Valor da execução","total")}{historyHeader("Recebido","received")}{historyHeader("Falta receber","remaining")}{historyHeader("Protocolado","protocol")}<th>Ações</th></tr></thead>
            <tbody>
              {visibleHistory.map(row=>{
                const name=recordNames.get(row.client_id||'')||row.client_name;
                const eligible=clients.find(c=>c.id===row.client_id);
                const balance=executionReceiptBalance(row.last_total_cents,receivedByRecord.get(row.id)||0);
                const canRegenerate=!!eligible&&missingExecutionFields(eligible).length===0;
                return <tr key={row.id}>
                  <td className="font-semibold">{row.client_id&&recordNames.has(row.client_id)?<Link href={'/app/clientes/'+row.client_id} className="hover:underline">{name}</Link>:name}</td>
                  <td>{row.comarca||'—'}</td>
                  <td>{row.last_generated_at?displayDate(row.last_generated_at):<span className="text-xs text-slate-500">Anterior (data não registrada)</span>}</td>
                  <td className="whitespace-nowrap tabular-nums">{balance.total==null?'—':formatReal(balance.total)}</td>
                  <td className="whitespace-nowrap tabular-nums text-emerald-700">{formatReal(balance.received)}</td>
                  <td className="whitespace-nowrap font-bold tabular-nums">{balance.remaining==null?'—':formatReal(balance.remaining)}{balance.excess>0&&<span className="block text-xs font-normal">Excedente: {formatReal(balance.excess)}</span>}</td>
                  <td>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="h-4 w-4" aria-label={'Protocolado: '+name} checked={!!row.protocolled_at} disabled={updating.includes(row.id)}
                        onChange={e=>void saveProtocol(row,e.target.checked)}/>
                      <span>{row.protocolled_at?displayDate(row.protocolled_at):'Pendente'}</span>
                    </label>
                  </td>
                  <td><div className="flex items-center gap-2">
                    <button type="button" className="inline-flex h-9 w-9 flex-none items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-50" aria-label={'Receber valor: '+name} title="Receber valor" onClick={()=>setReceiptRecordId(row.id)}><DollarSign size={19} strokeWidth={2.5} aria-hidden="true"/></button>
                    <button type="button" className="inline-flex h-9 w-9 flex-none items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-50 disabled:opacity-40 disabled:cursor-not-allowed" disabled={!canRegenerate||busy}
                      aria-label={'Gerar novamente: '+name}
                      title={canRegenerate?'Gerar novamente com os dados atuais':eligible?'Complete o cadastro para gerar':'Sem parcelas vencidas disponíveis'}
                      onClick={()=>row.client_id&&regenerate(row.client_id)}><RotateCw size={19} strokeWidth={2.5} aria-hidden="true"/></button>
                  </div></td>
                </tr>;
              })}
              {!visibleHistory.length&&<tr><td colSpan={8} className="text-slate-500">{records.length?'Nenhuma execução encontrada.':'Nenhuma execução registrada.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>:<>
    {regenerating.length>0&&<section className="card flex flex-wrap items-center justify-between gap-3 p-4">
      <b>Nova geração: {clients.filter(c=>regenerating.includes(c.id)).map(c=>c.name).join(', ')}</b>
      <button className="btn btn-secondary text-xs" type="button" disabled={busy}
        onClick={()=>{setSelected(ids=>ids.filter(id=>!regenerating.includes(id)));setRegenerating([]);}}>Cancelar nova geração</button>
    </section>}
    <section className="card p-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div><p className="text-xs text-slate-500">A gerar</p><p className="text-2xl font-black">{pendingClients.length}</p></div>
        <div><p className="text-xs text-slate-500">Prontos para executar</p><p className="text-2xl font-black">{pendingClients.filter(c=>missingExecutionFields(c).length===0).length}</p></div>
        <div><p className="text-xs text-slate-500">Cadastro pendente</p><p className="text-2xl font-black">{pendingClients.filter(c=>missingExecutionFields(c).length>0).length}</p></div>
        <div><p className="text-xs text-slate-500">Sem parcelas vencidas</p><p className="text-2xl font-black">{withoutOverdueCount}</p></div>
      </div>
    </section>
    <section className="card p-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="text-right"><b>{selectedClients.length} cliente(s) selecionado(s)</b><p className="text-xs text-slate-500">Principal total ainda em aberto: {formatReal(principalTotal)}</p></div>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="block max-w-sm text-sm font-semibold">
          Multa contratual adicional por cliente (R$)
          <input className="input mt-1 w-full" type="number" min="0" max="10000000" step="0.01"
            value={globalFine} onChange={e=>setGlobalFine(e.target.value)} aria-invalid={!fineIsValid}
            placeholder="1200.00" />
        </label>
        <div className="self-end text-sm text-slate-700">
          <p>Multa por cliente: <b>{fineIsValid?formatReal(globalFineCents):'Valor inválido'}</b></p>
          <p>Multas dos {selectedClients.length} cliente(s): <b>{fineIsValid?formatReal(selectedFineTotal):'—'}</b></p>
        </div>
      </div>
      <button type="button" className="btn btn-secondary mt-4 text-xs" disabled={!visibleReadyClients.length}
        onClick={()=>setSelected(current=>allVisibleReadySelected?current.filter(id=>!visibleReadyClients.some(c=>c.id===id)):Array.from(new Set([...current,...visibleReadyClients.map(c=>c.id)])))}>
        {allVisibleReadySelected?'Desmarcar resultados':'Selecionar resultados prontos'}
      </button>
    </section>
    {workingClients.length===0 && <section className="card p-5 text-sm text-slate-600">
      Nenhuma execução pendente de geração.
    </section>}
    {workingClients.length>0 && !readyClients.length && <section className="card p-5 text-sm text-slate-600">
      Complete os cadastros pendentes para gerar as execuções.
    </section>}
    {workingClients.length>0 && <section className="card p-4">
      <label className="block text-sm font-semibold" htmlFor="execution-client-search">Buscar cliente</label>
      <input id="execution-client-search" className="input mt-2 w-full" type="search" value={search}
        onChange={e=>setSearch(e.target.value)} placeholder="Digite o nome do cliente..." autoComplete="off" />
      <p className="mt-2 text-xs text-slate-500">{visibleClients.length} de {workingClients.length} cliente(s) · {visibleReadyClients.length} pronto(s) para seleção</p>
    </section>}
    {workingClients.length>0 && visibleClients.length===0 && <section className="card p-5 text-sm text-slate-600">Nenhum cliente encontrado para “{search}”.</section>}
    <div className="space-y-3">
      {visibleClients.map(client=>{
        const rows=rowsByClient.get(client.id)||[];
        const missing=missingExecutionFields(client);
        const overdue=rows.filter(row=>isOverdueCollectible(row,today));
        const future=rows.filter(row=>!isOverdueCollectible(row,today));
        const calculated=calculateExecution(rows,today);
        return <section className="card p-4" key={client.id}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 font-black">
              <input type="checkbox" className="h-4 w-4" disabled={missing.length>0} checked={selected.includes(client.id)} onChange={()=>toggle(client.id)} />
              {client.name}
            </label>
            <Link className="text-xs text-emerald-700 underline" href={'/app/clientes/'+client.id}>Ver ficha</Link>
          </div>
          {missing.length>0 && <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
            Cadastro pendente para gerar a execução: <b>{missing.join(', ')}</b>. <Link href={'/app/clientes/'+client.id} className="font-bold underline">Corrigir cadastro</Link>.
          </p>}
          <p className="mt-1 text-xs text-slate-500">Comarca: {extractClientComarca(client.address,client.city,client.state)||'A informar'}</p>
          <p className="mt-2 text-sm text-slate-600">{overdue.length} parcela(s) vencida(s) + {future.length} a vencer = {rows.length} parcela(s) restantes cobradas integralmente</p>
          <p className="mt-1 text-xs text-slate-500">Principal: {formatReal(calculated.principalCents)} · juros vencidos: {formatReal(calculated.interestCents)} · acréscimo fixo 10%: {formatReal(calculated.surchargeCents)}</p>
          <p className="mt-1 text-sm font-black">Montante devedor: {formatReal(calculated.amountDueCents)}</p>
          <details className="mt-3 text-xs text-slate-600"><summary className="cursor-pointer font-bold">Ver todas as {rows.length} parcelas incluídas</summary>
            <div className="mt-2 grid gap-1 md:grid-cols-2">
              {rows.map(row=><div key={row.id} className="rounded-lg border p-2">{formatBRDate(String(row.due_date))} · {formatReal(Math.round(Number(row.amount)*100))} · {isOverdueCollectible(row,today)?'Vencida':'A vencer (antecipação)'}</div>)}
            </div>
          </details>
          {selected.includes(client.id) && <p className="mt-2 text-xs text-slate-600">Multa adicional aplicada: {fineIsValid?formatReal(globalFineCents):'Valor inválido'} · Total com multa: {fineIsValid?formatReal(calculated.amountDueCents+globalFineCents):'—'}</p>}
        </section>;
      })}
    </div>
    <section className="card space-y-4 p-5">
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 h-4 w-4"
        checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
        <span>Conferi os contratos e a compatibilidade dos juros de 5% ao mês, do acréscimo fixo de 10% por parcela e da eventual multa contratual adicional com cada título.</span>
      </label>
      {hasFuture && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 h-4 w-4"
        checked={accelerationConfirmed} onChange={e=>setAccelerationConfirmed(e.target.checked)}/>
        <span>Confirmei, nos contratos selecionados, o fundamento de vencimento antecipado que autoriza cobrar também as parcelas ainda não vencidas.</span>
      </label>}
      <button type="button" className="btn btn-primary" disabled={busy||!fineIsValid||!confirmed||(hasFuture&&!accelerationConfirmed)||selectedClients.length===0} onClick={()=>void download()}>
        {busy?'Gerando arquivos...':'Baixar um ZIP com DOCX e PDF de todos os selecionados'}
      </button>
      {busy && <div className="space-y-2" role="status" aria-live="polite"><div className="flex items-center justify-between text-xs font-semibold text-slate-600"><span>{progressLabel}</span><span>{progress}%</span></div><div className="h-2.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-emerald-600 transition-all duration-300" style={{width:progress+'%'}}/></div></div>}
      {message && <p className="text-sm text-slate-700" role="status">{message}</p>}
    </section>
    </>}
    {receiptRecord&&<ExecutionReceiptDialog key={receiptRecord.id} record={receiptRecord} name={recordNames.get(receiptRecord.client_id||'')||receiptRecord.client_name} receipts={receiptGroups.get(receiptRecord.id)||[]} today={today} onSaved={receiptSaved} onClose={()=>{setReceiptRecordId(null);router.refresh();}}/>}
  </div>;
}

