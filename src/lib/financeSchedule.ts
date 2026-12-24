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
