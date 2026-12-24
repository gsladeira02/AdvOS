export function todayBrazil(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
export function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value+'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
export function financialStatus(requested: string, due: string|null|undefined, previous?: string, today = todayBrazil()) {
  if (requested === 'pago' || requested === 'cancelado') return requested;
  if (due && due < today) return 'atrasado';
  if (due && due >= today) return 'pendente';
  return previous === 'atrasado' ? 'atrasado' : 'pendente';
}
export function allowedFinancialStatus(requested: string, due: string|null|undefined, previous?: string, today = todayBrazil()) {
  if (requested === 'pago') return true;
  if (requested === 'cancelado') return financialStatus('pendente',due,previous,today)!=='atrasado';
  return requested === financialStatus(requested,due,previous,today);
}
export function installmentSchedule(total: string|number, count: number, firstDue: string, mode: string, interval: number) {
  const amount = Number(total), cents = Math.round(amount*100);
  if (!Number.isFinite(amount)||Math.abs(amount*100-cents)>0.00001||cents<=0||cents>999999999999) throw new Error('Informe um valor total positivo com até duas casas decimais.');
  if (!Number.isInteger(count)||count<1||count>120||cents<count) throw new Error('Informe de 1 a 120 parcelas, com valor mínimo de R$ 0,01 cada.');
  if (!validDate(firstDue)) throw new Error('Informe o primeiro vencimento válido.');
  if (mode!=='monthly'&&mode!=='interval') throw new Error('Periodicidade inválida.');
  if(mode==='interval'&&(!Number.isInteger(interval)||interval<1||interval>365))throw new Error('Informe um intervalo de 1 a 365 dias.');
  const first = new Date(firstDue+'T00:00:00Z'), base = Math.floor(cents/count), extra = cents%count;
  return Array.from({length:count},(_,i)=>{
    let date:Date;
    if(mode==='monthly'){
      const month = new Date(first.getTime());month.setUTCDate(1);month.setUTCMonth(month.getUTCMonth()+i);
      const last=new Date(month);last.setUTCMonth(last.getUTCMonth()+1);last.setUTCDate(0);
      month.setUTCDate(Math.min(first.getUTCDate(),last.getUTCDate()));date=month;
    }else{date=new Date(first);date.setUTCDate(date.getUTCDate()+i*interval);}
    return {amount:(base+(i<extra?1:0))/100,due_date:date.toISOString().slice(0,10),number:i+1,count};
  });
}

export type LateFees = { late_interest_monthly_pct: number|null; late_fine_type: 'percent'|'fixed'|null; late_fine_value: number|null };
export const DEFAULT_LATE_FEES: Readonly<LateFees> = {late_interest_monthly_pct:5,late_fine_type:'percent',late_fine_value:10};
function optionalDecimal(value:unknown,max:number,label:string) {
  if(value===null||value===undefined||value==='')return null;
  if(typeof value!=='number'&&typeof value!=='string')throw new Error(`${label} inválido.`);
  const n=Number(value),cents=Math.round(n*100);
  if(!Number.isFinite(n)||n<0||n>max||Math.abs(n*100-cents)>0.00001)throw new Error(`${label}: informe um valor válido com até duas casas decimais.`);
  return cents/100;
}
export function lateFeeSettings(input:any):LateFees {
  const rate=optionalDecimal(input?.late_interest_monthly_pct,100,'Juros ao mês');
  const type=input?.late_fine_type||null;
  if(type!==null&&type!=='percent'&&type!=='fixed')throw new Error('Tipo de multa inválido.');
  const value=type?optionalDecimal(input?.late_fine_value,type==='percent'?100:9999999999.99,'Multa'):null;
  if(type&&value===null)throw new Error('Informe o valor da multa.');
  return {late_interest_monthly_pct:rate,late_fine_type:type,late_fine_value:value};
}
export function asaasLateFeePayload(next:LateFees,previous?:LateFees) {
  const payload:Record<string,any>={};
  if(next.late_interest_monthly_pct!==null||previous?.late_interest_monthly_pct!=null)payload.interest={value:next.late_interest_monthly_pct??0};
  if(next.late_fine_type||previous?.late_fine_type)payload.fine={value:next.late_fine_value??0,type:(next.late_fine_type||previous?.late_fine_type)==='fixed'?'FIXED':'PERCENTAGE'};
  return payload;
}
// Responses and webhooks may omit these fields. Never erase saved settings on a partial response.
export function providerLateFees(payment:any):Partial<LateFees> {
  const result:Partial<LateFees>={};
  if(payment?.interest&&Object.hasOwn(payment.interest,'value')){
    try{result.late_interest_monthly_pct=optionalDecimal(payment.interest.value,100,'Juros');}catch{}
  }
  if(payment?.fine&&Object.hasOwn(payment.fine,'value')){
    const type=payment.fine.type==='FIXED'?'fixed':payment.fine.type==='PERCENTAGE'?'percent':null;
    if(type)try{const fine=optionalDecimal(payment.fine.value,type==='percent'?100:9999999999.99,'Multa');if(fine!==null){result.late_fine_type=type;result.late_fine_value=fine;}}catch{}
  }
  return result;
}
// Preserve original installment amount. Manual charges accrue simple interest on a 30-day month.
// Linked Asaas charges are calculated by the provider, including its business-day rules.
export function chargeBreakdown(row:any,today=todayBrazil()) {
  const cents=Math.max(0,Math.round(Number(row.amount||0)*100));
  const end=row.status==='pago'?String(row.paid_at||''):today;
  const linked=String(row.provider||'').toLowerCase()==='asaas'&&Boolean(row.external_id);
  const days=row.status==='cancelado'||!validDate(String(row.due_date||''))||!validDate(end)?0:Math.max(0,Math.round((Date.parse(end+'T00:00:00Z')-Date.parse(row.due_date+'T00:00:00Z'))/86400000));
  const fees=lateFeeSettings(row);
  const interest=days&&!linked?Math.round(cents*(fees.late_interest_monthly_pct||0)*days/3000):0;
  const fine=days&&!linked?Math.round(fees.late_fine_type==='fixed'?(fees.late_fine_value||0)*100:cents*(fees.late_fine_value||0)/100):0;
  return {principal:cents/100,interest:interest/100,fine:fine/100,total:(cents+interest+fine)/100,days,linked};
}

// Sum in integer cents so the summary agrees exactly with the individual charges.
export function chargeTotals(rows:any[],today=todayBrazil()) {
  const totals={principal:0,interest:0,fine:0,total:0,linked:0};
  for(const row of rows){
    const charge=chargeBreakdown(row,today);
    for(const key of ['principal','interest','fine','total'] as const)totals[key]+=Math.round(charge[key]*100);
    if(charge.linked)totals.linked++;
  }
  return {principal:totals.principal/100,interest:totals.interest/100,fine:totals.fine/100,total:totals.total/100,linked:totals.linked};
}
