import { todayBrazil, lastBusinessDay } from './financeSchedule';
export async function reconcileFinancialStatus(admin:any, firm?:string) {
  const today=lastBusinessDay(todayBrazil()), updated_at=new Date().toISOString();
  let overdue=admin.from('financial_installments').update({status:'atrasado',updated_at}).eq('status','pendente').lt('due_date',today);
  let future=admin.from('financial_installments').update({status:'pendente',updated_at}).eq('status','atrasado').gte('due_date',today);
  if(firm){overdue=overdue.eq('law_firm_id',firm);future=future.eq('law_firm_id',firm);}
  const [a,b]=await Promise.all([overdue,future]);if(a.error||b.error)throw a.error||b.error;
}
