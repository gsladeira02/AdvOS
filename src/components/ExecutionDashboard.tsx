'use client';

import { useMemo, useState } from 'react';
import { AppleDateField } from '@/components/AppleDateField';
import { executionDashboardTotals, executionDashboardMonth, executionComarcaKey, executionComarcaOptions, formatReal, formatBRDate, isExecutionReceiptDate, type ExecutionRecord, type ExecutionReceipt } from '@/lib/executionShared';

type DashboardPeriod='current'|'month'|'custom'|'all';

export function ExecutionDashboard({records,receipts,today,comarca,onComarcaChange}:{records:ExecutionRecord[];receipts:ExecutionReceipt[];today:string;comarca:string;onComarcaChange:(value:string)=>void}){
  const [period,setPeriod]=useState<DashboardPeriod>('current');
  const [month,setMonth]=useState(today.slice(0,7));
  const [from,setFrom]=useState(today.slice(0,7)+'-01');
  const [to,setTo]=useState(today);
  const range=useMemo(()=>{
    if(period==='all')return {start:null,end:today};
    if(period==='custom')return isExecutionReceiptDate(from,today)&&isExecutionReceiptDate(to,today)&&from<=to?{start:from,end:to}:null;
    return executionDashboardMonth(period==='current'?today.slice(0,7):month,today);
  },[period,month,from,to,today]);
  const comarcas=useMemo(()=>executionComarcaOptions(records.map(record=>record.comarca)),[records]);
  const totals=useMemo(()=>range?executionDashboardTotals(records,receipts,range.start,range.end,comarca):null,[records,receipts,range,comarca]);
  return <section className="card p-5">
    <h2 className="text-lg font-black">Dashboard de execuções</h2>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="block text-sm font-semibold">Período
        <select className="input mt-1 w-full" value={period} onChange={e=>setPeriod(e.target.value as DashboardPeriod)}>
          <option value="current">Mês atual</option><option value="month">Outro mês</option><option value="custom">Período específico</option><option value="all">Todo o período</option>
        </select>
      </label>
      <label className="block text-sm font-semibold">Comarca
        <select className="input mt-1 w-full" value={comarca} onChange={e=>onComarcaChange(e.target.value)}>
          <option value="all">Todas as comarcas</option>
          {comarcas.map(value=><option key={executionComarcaKey(value)} value={executionComarcaKey(value)}>{value}</option>)}
          {(records.some(record=>!executionComarcaKey(record.comarca))||comarca==='')&&<option value="">Não informada</option>}
          {comarca!=='all'&&comarca!==''&&!comarcas.some(value=>executionComarcaKey(value)===comarca)&&<option value={comarca}>Comarca sem resultados</option>}
        </select>
      </label>
    </div>
    {period==='month'&&<label className="mt-3 block max-w-xs text-sm font-semibold">Mês<input className="input mt-1 w-full" type="month" value={month} max={today.slice(0,7)} onChange={e=>setMonth(e.target.value)}/></label>}
    {period==='custom'&&<div className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="block text-sm font-semibold">Data inicial<AppleDateField className="input mt-1 w-full" type="date" value={from} max={today} onValueChange={setFrom} required/></label>
      <label className="block text-sm font-semibold">Data final<AppleDateField className="input mt-1 w-full" type="date" value={to} max={today} min={from} onValueChange={setTo} required/></label>
    </div>}
    {totals&&range?<div className="mt-4 grid gap-3 sm:grid-cols-2">
      <div className="rounded-xl border p-4">
        <p className="text-xs font-semibold text-slate-500">Recebidos no período</p>
        <p className="mt-1 text-2xl font-black tabular-nums text-emerald-700">{formatReal(totals.received)}</p>
        <p className="mt-1 text-xs text-slate-500">{totals.receiptsCount} recebimento(s)</p>
      </div>
      <div className="rounded-xl border p-4">
        <p className="text-xs font-semibold text-slate-500">A receber até {formatBRDate(range.end)}</p>
        <p className="mt-1 text-2xl font-black tabular-nums">{formatReal(totals.remaining)}</p>
        <p className="mt-1 text-xs text-slate-500">{totals.outstandingCount} execução(ões) com saldo{totals.unknownCount>0?' · '+totals.unknownCount+' sem valor informado':''}</p>
      </div>
    </div>:<p className="mt-3 text-sm text-red-700" role="alert">Selecione um período válido.</p>}
  </section>;
}

