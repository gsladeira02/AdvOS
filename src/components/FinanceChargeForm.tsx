'use client';
import {useState, type FormEvent} from 'react';
import {PAYMENT_METHOD_OPTIONS} from '@/lib/finance';
import {installmentSchedule,todayBrazil,lateFeeSettings,chargeBreakdown,DEFAULT_LATE_FEES} from '@/lib/financeSchedule';
import {money,dateBR} from '@/lib/utils';
export function FinanceChargeForm({clients}:{clients:{id:string,name:string}[]}){
  const [amount,setAmount]=useState(''),[count,setCount]=useState(1),[due,setDue]=useState(todayBrazil),[mode,setMode]=useState('monthly'),[interval,setIntervalDays]=useState(30),[busy,setBusy]=useState(false),[error,setError]=useState(''),[paid,setPaid]=useState(false);
  const [rate,setRate]=useState(String(DEFAULT_LATE_FEES.late_interest_monthly_pct)),[fineType,setFineType]=useState<string>(DEFAULT_LATE_FEES.late_fine_type||''),[fineValue,setFineValue]=useState(String(DEFAULT_LATE_FEES.late_fine_value));
  let fees:ReturnType<typeof lateFeeSettings>|null=null;try{fees=lateFeeSettings({late_interest_monthly_pct:rate,late_fine_type:fineType,late_fine_value:fineValue});}catch{}
  let preview:ReturnType<typeof installmentSchedule>=[];try{preview=installmentSchedule(amount,count,due,mode,interval);}catch{}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy)return;const data=new FormData(event.currentTarget);setBusy(true);setError('');
    try{const response=await fetch('/api/finance',{method:'POST',body:data});if(!response.ok){const result=await response.json().catch(()=>({}));throw new Error(result.error||'Não foi possível cadastrar a cobrança.');}window.location.assign(response.redirected?response.url:'/app/financeiro');}
    catch(e:any){setError(e.message||'Não foi possível cadastrar a cobrança.');setBusy(false);}
  }
  return <form action="/api/finance" method="post" onSubmit={submit} className="compact-form-grid grid gap-2.5 md:grid-cols-2 xl:grid-cols-4">
    <label><span className="label block">Cliente</span><select className="input compact-input w-full" name="client_id" required><option value="">Selecione</option>{clients.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
    <label><span className="label block">Descrição</span><input className="input compact-input w-full" name="description" required maxLength={500}/></label>
    <label><span className="label block">Valor total (R$)</span><input className="input compact-input w-full" name="amount" type="number" min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)} required/></label>
    <label><span className="label block">Quantidade de parcelas</span><input className="input compact-input w-full" name="installment_count" type="number" min={1} max={120} value={count} onChange={e=>setCount(Number(e.target.value))} required/></label>
    <label><span className="label block">Primeiro vencimento</span><input className="input compact-input w-full" name="due_date" type="date" required value={due} onChange={e=>setDue(e.target.value)}/></label>
    <label><span className="label block">Periodicidade</span><select className="input compact-input w-full" name="schedule_mode" value={mode} onChange={e=>setMode(e.target.value)}><option value="monthly">Mesmo dia de cada mês</option><option value="interval">Intervalo em dias</option></select></label>
    {mode==='interval'&&<label><span className="label block">Dias entre parcelas</span><input className="input compact-input w-full" name="interval_days" type="number" min={1} max={365} value={interval} onChange={e=>setIntervalDays(Number(e.target.value))} required/></label>}
    <label><span className="label block">Forma de pagamento</span><select className="input compact-input w-full" name="payment_method" defaultValue="">{PAYMENT_METHOD_OPTIONS.map(([v,l])=><option key={v||'none'} value={v}>{l}</option>)}</select></label>
    <label><span className="label block">Situação inicial</span><select className="input compact-input w-full" name="status" value={paid?'pago':'pendente'} onChange={e=>setPaid(e.target.value==='pago')}><option value="pendente">Em aberto (automático)</option><option value="pago">Pagamento recebido</option></select></label>
    <label><span className="label block">Juros ao mês (%)</span><input name="late_interest_monthly_pct" className="input compact-input w-full" type="number" min="0" max="100" step="0.01" placeholder="Sem juros" value={rate} onChange={e=>setRate(e.target.value)}/></label>
    <label><span className="label block">Multa por atraso</span><select name="late_fine_type" className="input compact-input w-full" value={fineType} onChange={e=>{setFineType(e.target.value);setFineValue('')}}><option value="">Sem multa</option><option value="percent">Percentual (%)</option><option value="fixed">Valor fixo (R$)</option></select></label>
    {fineType&&<label><span className="label block">Multa ({fineType==='percent'?'%':'R$'}) por parcela</span><input name="late_fine_value" className="input compact-input w-full" type="number" min="0" max={fineType==='percent'?100:9999999999.99} step="0.01" required value={fineValue} onChange={e=>setFineValue(e.target.value)}/></label>}
    {error&&<p role="alert" className="text-xs font-bold text-red-700 md:col-span-2 xl:col-span-4">{error}</p>}
    {preview.length>0&&<div className="md:col-span-2 xl:col-span-4 max-h-48 overflow-auto rounded-xl border border-slate-200"><table className="spreadsheet w-full"><thead><tr><th>Parcela</th><th>Vencimento</th><th>Valor original</th><th>Juros</th><th>Multa</th><th>Total atualizado</th><th>Status</th></tr></thead><tbody>{preview.map(p=>{const charge=chargeBreakdown({...p,...fees,status:paid?'pago':'atrasado',paid_at:paid?todayBrazil():null});return <tr key={p.number}><td>{p.number}/{p.count}</td><td>{dateBR(p.due_date)}</td><td>{money(charge.principal)}</td><td>{fees?money(charge.interest):'—'}</td><td>{fees?money(charge.fine):'—'}</td><td>{fees?money(charge.total):'—'}</td><td>{paid?'Pagamento recebido':p.due_date<todayBrazil()?'Em atraso':'Aguardando pagamento'}</td></tr>})}</tbody></table></div>}
    <button className="btn btn-primary md:col-span-2 xl:col-span-4" disabled={busy||!preview.length||!fees}>{busy?'Cadastrando…':count===1?'Cadastrar cobrança':'Cadastrar parcelas'}</button>
  </form>;
}
