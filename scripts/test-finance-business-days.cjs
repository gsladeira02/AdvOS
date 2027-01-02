const {test}=require('node:test');
const assert=require('node:assert/strict');
const f=process.features.typescript?require('../src/lib/financeSchedule.ts'):(()=>{
 const ts=require('typescript'),fs=require('node:fs'),vm=require('node:vm'),exports={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/financeSchedule.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,Date,Intl});
 return exports;
})();
test('year-end retains pending statuses until first business day and preserves paid/cancelled',()=>{
 for(const date of ['2026-12-31','2027-01-01','2027-01-02','2027-01-03']){
  for(const due of ['2026-12-31']){
   assert.equal(f.financialStatus('atrasado',due,undefined,date),'pendente');
   assert.equal(f.businessDaysLate(due,date),0);
   assert.equal(f.allowedFinancialStatus('atrasado',due,'pendente',date),false);
  }
 }
 for(const due of ['2026-12-31','2027-01-01','2027-01-02','2027-01-03']){
  assert.equal(f.financialStatus('pendente',due,undefined,'2027-01-04'),'atrasado');
  assert.equal(f.businessDaysLate(due,'2027-01-04'),1);
 }
 assert.equal(f.financialStatus('pendente','2026-12-30',undefined,'2026-12-31'),'atrasado');
 assert.equal(f.financialStatus('pendente','2026-12-30',undefined,'2027-01-02'),'atrasado');
 assert.equal(f.financialStatus('pago','2026-12-31',undefined,'2027-01-04'),'pago');
 assert.equal(f.financialStatus('cancelado','2026-12-31',undefined,'2027-01-04'),'cancelado');
});
test('ordinary weekends and recurring fixed/movable banking holidays',()=>{
 assert.equal(f.financialStatus('pendente','2027-01-08',undefined,'2027-01-10'),'pendente');
 assert.equal(f.financialStatus('pendente','2027-01-08',undefined,'2027-01-11'),'atrasado');
 for(const date of ['2027-02-08','2027-02-09','2027-03-26','2027-04-21','2027-05-27','2026-11-20'])assert.equal(f.isBusinessDay(date),false,date);
 assert.equal(f.isBusinessDay('2027-02-10'),true);
 assert.equal(f.isBusinessDay('2026-12-31'),true);
 assert.equal(f.financialStatus('pendente','2027-02-05',undefined,'2027-02-09'),'pendente');
 assert.equal(f.financialStatus('pendente','2027-02-05',undefined,'2027-02-10'),'atrasado');
});
test('Hoje carries pending unpaid installments through the break and the first workday only',()=>{
 for(const date of ['2026-12-31','2027-01-01','2027-01-02','2027-01-03','2027-01-04']){
  assert.equal(f.matchesFinancialToday('2026-12-30','atrasado',date),false);
  assert.equal(f.matchesFinancialToday('2026-12-31','pendente',date),true);
  assert.equal(f.matchesFinancialToday('2026-12-29','atrasado',date),false);
  assert.equal(f.matchesFinancialToday('2026-12-30','pago',date),false);
 }
 assert.equal(f.matchesFinancialToday('2026-12-31','atrasado','2027-01-05'),false);
 assert.equal(f.matchesFinancialToday('2027-01-04','pendente','2027-01-04'),true);
 assert.equal(f.matchesFinancialToday('2027-01-05','pendente','2027-01-04'),false);
 assert.equal(f.matchesFinancialToday('2027-01-04','atrasado','2027-01-05'),false);
});
test('no extra fees before lateness; existing overdue rows remain late on weekends without accumulating more days',()=>{
 const row={amount:300,due_date:'2026-12-31',status:'atrasado',late_interest_monthly_pct:5,late_fine_type:'percent',late_fine_value:10};
 assert.equal(f.chargeBreakdown(row,'2027-01-03').total,300);
 assert.equal(f.chargeBreakdown(row,'2027-01-04').total,330.5);
 assert.equal(f.chargeBreakdown(row,'2027-01-08').total,f.chargeBreakdown(row,'2027-01-10').total);
 assert.equal(f.financialStatus('atrasado',row.due_date,undefined,'2027-01-10'),'atrasado');
 assert.equal(f.chargeBreakdown({...row,status:'pago',paid_at:'2027-01-03'},'2027-01-10').total,300);
});
test('business-day count matches the daily calendar across years, including leap years',()=>{
 const start='2023-12-20', end='2028-04-30';
 let expected=0;
 for(let time=Date.parse(start)+86400000;time<=Date.parse(end);time+=86400000){
  const date=new Date(time).toISOString().slice(0,10);
  if(f.isBusinessDay(date))expected++;
 }
 assert.equal(f.businessDaysLate(start,end),expected);
});
