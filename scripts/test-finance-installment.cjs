const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const ts=require('typescript');
const vm=require('node:vm');
const rulesCode=ts.transpileModule(readFileSync('src/lib/financeSchedule.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;const rules={};vm.runInNewContext(rulesCode,{exports:rules,Date,Intl});
const id='f7f91d23-8f91-4381-9c18-b1d523ba11ab';
const client='40a84a0b-abcd-4e00-a53f-158fb57d7ad4';
const source=ts.transpileModule(readFileSync('src/app/api/finance/installment/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
function setup(asaas=false,failProvider=false){
 const writes=[],remote=[];
 const record={id,contract_id:'contract',amount:250,status:'pendente',paid_at:null,due_date:'2099-12-20',payment_method:asaas?'pix':'dinheiro',billing_type:asaas?'PIX':null,provider:asaas?'asaas':null,external_id:asaas?'pay_demo':null,raw_payload:{parcela:'Parcela 2/5'},financial_contracts:{description:'Honorários - parcela 2/5',clients:{id:client,name:'Cliente teste'}}};
 const contract={id:'contract',description:'Honorários - parcela 2/5',client_id:client,total_amount:250};
 class Query{
  constructor(table){this.table=table}
  select(){return this}
  eq(){return this}
  update(data){writes.push({table:this.table,action:'update',data});this.updated=data;return this}
  insert(data){writes.push({table:this.table,action:'insert',data});return this}
  maybeSingle(){return Promise.resolve({data:this.table==='clients'?{id:client}:this.table==='financial_contracts'?contract:record,error:null})}
  single(){return Promise.resolve({data:{...record,...this.updated},error:null})}
  then(resolve){return Promise.resolve({count:1,error:null}).then(resolve)}
 }
 class SecurityError extends Error{constructor(message,status){super(message);this.status=status}}
 const exports={};
 const dependencies={
  'next/server':{NextResponse:{json:(data,{status=200}={})=>({data,status})}},
  '@/lib/current':{getCurrentProfile:async()=>({session:{user:{id:'user'}},profile:{law_firm_id:'firm'}})},
  '@/lib/supabase/admin':{createAdminSupabase:()=>({from:table=>new Query(table)})},
  '@/lib/security':{readJsonBody:async req=>req.json(),SecurityError,publicErrorMessage:e=>e.message},
  '@/lib/audit':{recordSecurityEvent:async()=>{}},
  '@/lib/integrations':{getIntegrationConfig:async()=>({configured:true,token:'mock',baseUrl:'https://sandbox.invalid'})},
  '@/lib/financeSchedule':rules,
  '@/lib/finance':{paymentMethodFromBillingType:type=>type==='PIX'?'pix':'boleto'},
 };
 vm.runInNewContext(source,{exports,require:key=>dependencies[key],URL,Date,fetch:async(url,options)=>{remote.push({url,method:options.method,data:JSON.parse(options.body)});return {ok:!failProvider,json:async()=>failProvider?{errors:[{description:'Bloqueada'}]}:{id:'pay_demo',status:'PENDING',value:300,dueDate:'2099-12-22',billingType:'BOLETO'}}}});
 const body={installmentId:id,action:'edit',description:'Descrição atualizada',amount:300,dueDate:'2099-12-22',status:'pendente',paymentMethod:asaas?'boleto':'dinheiro',clientId:'malicious-change'};
 return {exports,writes,remote,body,record,req:()=>({json:async()=>body})};
}
test('GET loads selected charge including linked client and existing installment',async()=>{
 const s=setup();const r=await s.exports.GET({url:'https://local/api/finance/installment?id='+id});assert.equal(r.status,200);assert.equal(r.data.installment.financial_contracts.clients.name,'Cliente teste');assert.equal(r.data.installment.installmentLabel,'Parcela 2/5');assert.equal(r.data.installment.amount,250);assert.equal(s.writes.length,0);
});
test('manual edit updates selected row without changing client or inserting charge',async()=>{
 const s=setup();const r=await s.exports.POST(s.req());assert.equal(r.status,200);assert.equal(r.data.installment.amount,300);assert.equal(r.data.installment.financial_contracts.clients.id,client);assert.equal(s.writes.filter(w=>w.action==='insert').length,0);assert.equal(s.remote.length,0);
});
test('Asaas edit uses PUT on existing payment and applies provider response',async()=>{
 const s=setup(true);const r=await s.exports.POST(s.req());assert.equal(r.status,200);assert.equal(s.remote.length,1);assert.equal(s.remote[0].url,'https://sandbox.invalid/payments/pay_demo');assert.equal(s.remote[0].method,'PUT');assert.equal(s.remote[0].data.value,300);assert.equal(s.remote[0].data.billingType,'BOLETO');assert.equal(r.data.installment.payment_method,'boleto');assert.equal(s.writes.filter(w=>w.action==='insert').length,0);
});
test('Asaas refusal leaves local data unchanged',async()=>{
 const s=setup(true,true);const r=await s.exports.POST(s.req());assert.equal(r.status,400);assert.equal(s.writes.length,0);assert.match(r.data.error,/Bloqueada/);
});
test('Asaas status cannot be changed locally',async()=>{
 const s=setup(true);s.body.status='pago';const r=await s.exports.POST(s.req());assert.equal(r.status,400);assert.equal(s.writes.length,0);assert.equal(s.remote.length,0);
});
test('stale editor is rejected before any provider or database mutation',async()=>{
 const s=setup(true);s.body.expectedUpdatedAt='old-version';const r=await s.exports.POST(s.req());assert.equal(r.status,409);assert.equal(s.writes.length,0);assert.equal(s.remote.length,0);
});
test('editing a local charge saves the configured fees without modifying its principal',async()=>{
 const s=setup();Object.assign(s.body,{amount:250,late_interest_monthly_pct:'2.50',late_fine_type:'fixed',late_fine_value:'25'});
 const r=await s.exports.POST(s.req());assert.equal(r.status,200);assert.equal(r.data.installment.amount,250);assert.equal(r.data.installment.late_interest_monthly_pct,2.5);assert.equal(r.data.installment.late_fine_value,25);
});
test('editing Asaas forwards explicit fixed fine and monthly interest',async()=>{
 const s=setup(true);Object.assign(s.body,{late_interest_monthly_pct:2,late_fine_type:'fixed',late_fine_value:25});
 const r=await s.exports.POST(s.req());assert.equal(r.status,200);assert.deepEqual(s.remote[0].data.interest,{value:2});assert.deepEqual(s.remote[0].data.fine,{value:25,type:'FIXED'});
});
