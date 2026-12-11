'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { unzipSync, zipSync } from 'fflate';
import { calculateExecution, isOverdueCollectible, missingExecutionFields, extractClientComarca, formatReal, formatBRDate, type ExecutionClient, type ExecutionInstallment } from '@/lib/executionShared';

export function ExecutionsBuilder({clients, installments, today, incompleteCount, withoutOverdueCount}: {
  clients: ExecutionClient[]; installments: ExecutionInstallment[];
  today: string; incompleteCount: number; withoutOverdueCount: number;
}) {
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
  const readyClients=useMemo(()=>clients.filter(c=>missingExecutionFields(c).length===0),[clients]);
  const normalizedSearch=search.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
  const visibleClients=useMemo(()=>!normalizedSearch?clients:clients.filter(c=>c.name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').includes(normalizedSearch)),[clients,normalizedSearch]);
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

  async function download() {
    setMessage('');
    if (!selectedClients.length) return setMessage('Selecione ao menos um cliente.');
    if (!confirmed) return setMessage('Confira os encargos e confirme as condições contratuais.');
    if (hasFuture && !accelerationConfirmed) return setMessage('Confirme a existência de fundamento contratual para cobrar parcelas futuras.');
    if (!fineIsValid) return setMessage('Informe um valor válido de multa contratual (de R$ 0,00 a R$ 10.000.000,00).');
    try {
      const selections=selectedClients.map(c=>({clientId:c.id}));
      setBusy(true);setProgress(0);setProgressLabel('Preparando os documentos…');
      const combined:Record<string,Uint8Array>={};
      const batches=Array.from({length:Math.ceil(selections.length/10)},(_,i)=>selections.slice(i*10,(i+1)*10));
      for(let index=0;index<batches.length;index++){
        const response=await fetch('/api/executions/generate',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({selections:batches[index],additionalFineCents:globalFineCents,confirmed:true,accelerationConfirmed:hasFuture?accelerationConfirmed:false})});
        if(!response.ok){const x=await response.json().catch(()=>({}));throw Error(x.error||'Falha ao gerar documentos.');}
        const zipBytes=new Uint8Array(await response.arrayBuffer());
        const files=unzipSync(zipBytes);
        const folder='Execucoes Judiciais/Pasta '+String(index+1).padStart(2,'0')+'/';
        for(const [path,data] of Object.entries(files)){
          const filename=path.split('/').pop()||path;
          combined[folder+filename]=data;
        }
        const done=Math.min((index+1)*10,selections.length);
        setProgress(Math.round(done/selections.length*100));
        setProgressLabel(`Gerados ${done} de ${selections.length} clientes`);
      }
      setProgressLabel('Compactando os arquivos…');
      const finalZip=zipSync(combined,{level:6});
      const blob=new Blob([finalZip],{type:'application/zip'});
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');
      link.href=url; link.download='Execucoes Judiciais - '+today+'.zip';document.body.appendChild(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
      setProgress(100);setProgressLabel('Concluído');
      setMessage('Documentos gerados. Revise os arquivos antes do protocolo.');
    }catch(err:any){setMessage(String(err?.message||err));setProgressLabel('');}finally{setBusy(false);}
  }

  return <div className="space-y-5">
    <section className="card p-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div><p className="text-xs text-slate-500">Com parcelas vencidas</p><p className="text-2xl font-black">{clients.length}</p></div>
        <div><p className="text-xs text-slate-500">Prontos para executar</p><p className="text-2xl font-black">{readyClients.length}</p></div>
        <div><p className="text-xs text-slate-500">Cadastro pendente</p><p className="text-2xl font-black">{incompleteCount}</p></div>
        <div><p className="text-xs text-slate-500">Sem parcelas vencidas</p><p className="text-2xl font-black">{withoutOverdueCount}</p></div>
      </div>
      <p className="mt-3 text-xs text-slate-500">Data-base: {formatBRDate(today)}. Quitadas e canceladas ficam de fora. Clientes devem ter pelo menos uma parcela já vencida e não paga.</p>
    </section>
    <section className="card p-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <p className="max-w-md flex-1 text-sm text-slate-600">A comarca é definida automaticamente pela cidade do endereço de cada cliente.</p>
        <div className="text-right"><b>{selectedClients.length} cliente(s) selecionado(s)</b><p className="text-xs text-slate-500">Principal total ainda em aberto: {formatReal(principalTotal)}</p></div>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="block max-w-sm text-sm font-semibold">
          Multa contratual adicional por cliente (R$)
          <input className="input mt-1 w-full" type="number" min="0" max="10000000" step="0.01"
            value={globalFine} onChange={e=>setGlobalFine(e.target.value)} aria-invalid={!fineIsValid}
            placeholder="1200.00" />
          <span className="mt-1 block text-xs font-normal text-slate-500">Predefinida em R$ 1.200,00. Defina uma única vez; o mesmo valor será incluído na execução de cada cliente selecionado.</span>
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
    {clients.length===0 && <section className="card p-5 text-sm text-slate-600">
      Nenhum cliente possui parcela vencida e não paga no momento.
    </section>}
    {clients.length>0 && !readyClients.length && <section className="card p-5 text-sm text-slate-600">
      Há clientes com pelo menos uma parcela em atraso, mas todos precisam completar os dados indicados abaixo antes da geração dos documentos judiciais.
    </section>}
    {clients.length>0 && <section className="card p-4">
      <label className="block text-sm font-semibold" htmlFor="execution-client-search">Buscar cliente</label>
      <input id="execution-client-search" className="input mt-2 w-full" type="search" value={search}
        onChange={e=>setSearch(e.target.value)} placeholder="Digite o nome do cliente..." autoComplete="off" />
      <p className="mt-2 text-xs text-slate-500">{visibleClients.length} de {clients.length} cliente(s) · {visibleReadyClients.length} pronto(s) para seleção</p>
    </section>}
    {clients.length>0 && visibleClients.length===0 && <section className="card p-5 text-sm text-slate-600">Nenhum cliente encontrado para “{search}”.</section>}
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
          <p className="mt-1 text-xs text-slate-500">Comarca: {extractClientComarca(client.address)||'A informar'}</p>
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
      <button type="button" className="btn btn-primary" disabled={busy||!fineIsValid||!confirmed||(hasFuture&&!accelerationConfirmed)||selected.length===0} onClick={()=>void download()}>
        {busy?'Gerando arquivos...':'Baixar um ZIP com DOCX e PDF de todos os selecionados'}
      </button>
      {busy && <div className="space-y-2" role="status" aria-live="polite"><div className="flex items-center justify-between text-xs font-semibold text-slate-600"><span>{progressLabel}</span><span>{progress}%</span></div><div className="h-2.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-emerald-600 transition-all duration-300" style={{width:progress+'%'}}/></div></div>}
      {message && <p className="text-sm text-slate-700" role="status">{message}</p>}
      <p className="text-xs text-slate-500">Cada cliente terá um DOCX e um PDF. A partir de 41 clientes, o ZIP terá duas pastas de até 40; a cada novo grupo de 40 será criada mais uma pasta.</p>
    </section>
  </div>;
}
