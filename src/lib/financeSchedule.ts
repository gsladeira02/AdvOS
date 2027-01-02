export function todayBrazil(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
export function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value+'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
// National Brazilian holidays and days without public banking service.
// Easter-based days are calculated for every year, not a hard-coded 2027 list.
const DAY_MS = 86400000;
const holidayCache = new Map<number, Set<string>>();
function isoDay(date: Date) { return date.toISOString().slice(0,10); }
function shiftDay(value: string, days: number) {
  return isoDay(new Date(Date.parse(value+'T00:00:00Z')+days*DAY_MS));
}
function easterSunday(year: number) {
  const a=year%19, b=Math.floor(year/100), c=year%100;
  const d=Math.floor(b/4), e=b%4, f=Math.floor((b+8)/25), g=Math.floor((b-f+1)/3);
  const h=(19*a+b-d-g+15)%30, i=Math.floor(c/4), k=c%4;
  const l=(32+2*e+2*i-h-k)%7, m=Math.floor((a+11*h+22*l)/451), n=h+l-7*m+114;
  return `${String(year).padStart(4,'0')}-${String(Math.floor(n/31)).padStart(2,'0')}-${String(n%31+1).padStart(2,'0')}`;
}
function holidays(year: number) {
  const cached=holidayCache.get(year); if(cached)return cached;
  const prefix=String(year).padStart(4,'0');
  const dates=new Set(['01-01','04-21','05-01','09-07','10-12','11-02','11-15','12-25'].map(d=>prefix+'-'+d));
  if(year>=2024)dates.add(prefix+'-11-20');
  const easter=easterSunday(year);
  for(const offset of [-48,-47,-2,60])dates.add(shiftDay(easter,offset));
  // 31/12 counts as a working day for status transitions by office policy.
  holidayCache.set(year,dates);
  return dates;
}
export function isBusinessDay(value: string) {
  if(!validDate(value))return false;
  const day=new Date(value+'T00:00:00Z').getUTCDay();
  return day!==0&&day!==6&&!holidays(Number(value.slice(0,4))).has(value);
}
export function lastBusinessDay(today: string) {
  if(!validDate(today))return today;
  let day=today;
  while(!isBusinessDay(day))day=shiftDay(day,-1);
  return day;
}
// A charge first becomes overdue at 00:00 on the first business day strictly after its due date.
export function isFinancialOverdue(due: string|null|undefined, today=todayBrazil()) {
  return Boolean(due&&validDate(due)&&validDate(today)&&due<lastBusinessDay(today));
}
// Count business days strictly after the contractual due date, through the reference date.
export function businessDaysLate(due: string|null|undefined, end: string) {
  if(!due||!validDate(due)||!validDate(end)||due>=end)return 0;
  const total=Math.round((Date.parse(end+'T00:00:00Z')-Date.parse(due+'T00:00:00Z'))/DAY_MS);
  let days=Math.floor(total/7)*5;
  for(let i=1;i<=total%7;i++){
    const weekday=new Date(shiftDay(due,i)+'T00:00:00Z').getUTCDay();
    if(weekday!==0&&weekday!==6)days++;
  }
  for(let year=Number(due.slice(0,4));year<=Number(end.slice(0,4));year++){
    for(const holiday of Array.from(holidays(year))){
      if(holiday<=due||holiday>end)continue;
      const weekday=new Date(holiday+'T00:00:00Z').getUTCDay();
      if(weekday!==0&&weekday!==6)days--;
    }
  }
  return Math.max(0,days);
}
// On a break (or the first business day after it), "Hoje" also shows unpaid
// installments carried over from the last business day before the break.
export function matchesFinancialToday(due: string, status: string, today=todayBrazil()) {
  if(!validDate(due)||!validDate(today))return false;
  if(due===today)return true;
  if(!['pendente','atrasado'].includes(status)||due>today)return false;
  const previous=shiftDay(today,-1);
  if(isBusinessDay(today)&&isBusinessDay(previous))return false;
  return due>=lastBusinessDay(previous);
}
export function financialStatus(requested: string, due: string|null|undefined, previous?: string, today = todayBrazil()) {
  if (requested === 'pago' || requested === 'cancelado') return requested;
  if (due && validDate(due)) return isFinancialOverdue(due,today) ? 'atrasado' : 'pendente';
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
// Preserve original installment amount. Manual charges accrue simple interest per overdue business day on a 30-day month.
// Linked Asaas charges are calculated by the provider, including its business-day rules.
export function chargeBreakdown(row:any,today=todayBrazil()) {
  const cents=Math.max(0,Math.round(Number(row.amount||0)*100));
  const end=row.status==='pago'?String(row.paid_at||''):today;
  const linked=String(row.provider||'').toLowerCase()==='asaas'&&Boolean(row.external_id);
  const days=row.status==='cancelado'?0:businessDaysLate(row.due_date,end);
  const fees=lateFeeSettings(row);
  const interest=days&&!linked?Math.round(cents*(fees.late_interest_monthly_pct||0)*days/3000):0;
  const fine=days&&!linked?Math.round(fees.late_fine_type==='fixed'?(fees.late_fine_value||0)*100:cents*(fees.late_fine_value||0)/100):0;
  return {principal:cents/100,interest:interest/100,fine:fine/100,total:(cents+interest+fine)/100,days,linked};
}
