const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function load(file,deps={}) {
 const exports={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
 {exports,require:k=>deps[k],Date,Intl,AbortSignal,console:{error(){}}});
 return exports;
}
const utils=load('src/lib/utils.ts'), finance=load('src/lib/financeSchedule.ts');
const messages=load('src/lib/messageTemplates.ts',{'./utils':utils});
const whatsapp=load('src/lib/whatsapp.ts',{'./utils':utils});
const available=load('src/lib/metaTemplateAvailability.ts');
const batch=load('src/lib/financeBatchCharge.ts',{'./financeSchedule':finance,'./messageTemplates':messages,'./metaTemplateAvailability':available,'./whatsapp':whatsapp});
const TODAY='2027-01-04';
const uuid='00000000-0000-4000-8000-000000000001';
const row=(id,due_date,status='pendente',extra={})=>({id,due_date,status,amount:100,financial_contracts:{description:'Parcela 2/5',clients:{id:'client',name:'ANA DA SILVA',whatsapp:'27999999999'}},...extra});
const makeTemplate=(name,body,extra={})=>({id:name,name,slug:name,body,meta_template_name:name,meta_template_language:'pt_BR',active:true,meta_sync_status:'APPROVED',meta_sync_ready:true,...extra});
const overdue=makeTemplate('cobranca_vencida','Olá {{1}}, sou {{2}}. Vencimento: {{3}}. Valor: {{4}}.');
const dueToday=makeTemplate('cobranca_vencendo_hoje','Olá {{1}}, parcela {{2}} vence hoje. Valor: {{3}}. Data: {{4}}.');
const reminder=makeTemplate('lembrete_pagamento','Olá {{1}}, parcela {{2}}, valor {{3}}, vencimento {{4}}.');
const templates=[overdue,dueToday,reminder];
const context={firmName:'Escritório',userName:'Gabriel'};
const ids=result=>Array.from(result,r=>r.id);
test('all, exact date and inclusive period cover every eligible row, not just the visible page',()=>{
 const rows=[row('a','2026-12-01'),row('b','2026-12-31'),row('c',TODAY),row('d','2027-01-05'),row('paid','2026-12-31','pago'),row('cancelled','2026-12-31','cancelado'),row('b','2026-12-31')];
 assert.deepEqual(ids(batch.filterBatchRows(rows,'overdue','all','','',TODAY)),['a','b']);
 assert.deepEqual(ids(batch.filterBatchRows(rows,'overdue','date','2026-12-31','',TODAY)),['b']);
 assert.deepEqual(ids(batch.filterBatchRows(rows,'overdue','period','2026-12-01','2026-12-31',TODAY)),['a','b']);
 assert.deepEqual(ids(batch.filterBatchRows(rows,'reminder','all','','',TODAY)),['c','d']);
 assert.deepEqual(ids(batch.filterBatchRows(rows,'overdue','period','2026-12-31','2026-12-01',TODAY)),[]);
 const many=Array.from({length:60},(_,i)=>row(String(i),'2026-12-31'));
 assert.equal(batch.filterBatchRows(many,'overdue','all','','',TODAY).length,60);
});
test('today uses the due-today template, future uses only the generic reminder, overdue uses the overdue model and updated amount',()=>{
 const today=batch.prepareBatchCharge(row('a',TODAY),'reminder',templates,context,TODAY);
 assert.equal(today.ok,true); assert.equal(today.payload.templateName,'cobranca_vencendo_hoje');
 assert.match(today.payload.message,/Ana.*2\/5 vence hoje/);
 const future=batch.prepareBatchCharge(row('b','2027-01-05'),'reminder',templates,context,TODAY);
 assert.equal(future.payload.templateName,'lembrete_pagamento'); assert.doesNotMatch(future.payload.message,/vence hoje/);
 assert.equal(batch.prepareBatchCharge(row('b','2027-01-05'),'reminder',[dueToday],context,TODAY).ok,false);
 const late=batch.prepareBatchCharge(row('c','2026-12-02','atrasado',{late_interest_monthly_pct:5,late_fine_type:'percent',late_fine_value:10}),'overdue',templates,context,TODAY);
 assert.equal(late.payload.templateName,'cobranca_vencida'); assert.match(late.payload.message,/113,50/);
 assert.equal(late.payload.phone,'5527999999999'); assert.match(late.payload.message,/Ana, sou Gabriel/);
});
test('paid, cancelled, missing phone and unavailable templates are never sendable',()=>{
 for(const status of ['pago','cancelado']) assert.equal(batch.prepareBatchCharge(row('a','2026-12-01',status),'overdue',templates,context,TODAY).ok,false);
 assert.equal(batch.prepareBatchCharge(row('a','2026-12-01','atrasado',{financial_contracts:{clients:{id:'client',name:'Ana',phone:'123'}}}),'overdue',templates,context,TODAY).ok,false);
 assert.equal(batch.prepareBatchCharge(row('a','2026-12-01'),'overdue',[{...overdue,meta_sync_status:'PENDING'}],context,TODAY).ok,false);
 assert.equal(batch.prepareBatchCharge(row('a','2026-12-01'),'overdue',[{...overdue,meta_sync_ready:false}],context,TODAY).ok,false);
});
class SecurityError extends Error {constructor(message,status){super(message);this.status=status;}}
const fixedBatch={...batch,prepareBatchCharge:(...args)=>batch.prepareBatchCharge(...args,TODAY)};
const server=load('src/lib/financeBatchServer.ts',{'./financeBatchCharge':fixedBatch,'./security':{SecurityError}});
function adminFor(item,catalog=templates){
 const filters=[];
 function from(table){
  const data=table==='financial_installments'?item:table==='message_templates'?catalog:{name:'Escritório'};
  const q={select(){return q},eq(key,value){filters.push([table,key,value]);return q},order(){return q},maybeSingle(){return Promise.resolve({data,error:null})},then(resolve){return Promise.resolve({data,error:null}).then(resolve)}};
  return q;
 }
 return {from,filters};
}
test('server reloads selected installment and template within the active firm and rejects changes, paid rows, and cross-firm rows',async()=>{
 const item=row(uuid,'2026-12-01'), profile={law_firm_id:'firm',full_name:'Gabriel'};
 const reviewed=batch.prepareBatchCharge(item,'overdue',templates,context,TODAY);
 const input={installmentId:uuid,kind:'overdue',snapshot:reviewed.snapshot};
 const admin=adminFor(item);
 const payload=await server.resolveFinanceBatchCharge(admin,profile,input);
 assert.equal(payload.templateName,'cobranca_vencida');
 assert.ok(admin.filters.some(x=>x.join(':')==='financial_installments:law_firm_id:firm'));
 assert.ok(admin.filters.some(x=>x.join(':')==='message_templates:law_firm_id:firm'));
 assert.ok(admin.filters.some(x=>x.join(':')==='financial_installments:id:'+uuid));
 await assert.rejects(()=>server.resolveFinanceBatchCharge(adminFor({...item,status:'pago'}),profile,input),/não está mais elegível/);
 await assert.rejects(()=>server.resolveFinanceBatchCharge(adminFor({...item,amount:300}),profile,input),/Dados da cobrança alterados/);
 await assert.rejects(()=>server.resolveFinanceBatchCharge(adminFor(null),profile,input),/não encontrada/);
});
test('existing send endpoint ignores client-supplied phone, content, and template for the batch request',async()=>{
 let captured;
 const requestId='00000000-0000-4000-8000-000000000009';
 const verified={phone:'5527999999999',clientId:'client',message:'Mensagem verificada',templateName:'cobranca_vencida',templateLanguage:'pt_BR',templateParameters:['Ana']};
 const q={insert(){return q},update(){return q},eq(){return q},then(resolve){return Promise.resolve({error:null}).then(resolve)}};
 const route=load('src/app/api/whatsapp/send/route.ts',{
  'node:crypto':require('node:crypto'),'next/server':{NextResponse:{json:(data,{status=200}={})=>({data,status})}},
  '@/lib/current':{getCurrentProfile:async()=>({session:{user:{id:'user'}},profile:{law_firm_id:'firm'}})},
  '@/lib/supabase/admin':{createAdminSupabase:()=>({from:()=>q})},
  '@/lib/security':{readJsonBody:async req=>req.json(),enforceRateLimit:async()=>{},SecurityError,publicErrorMessage:e=>e.message},
  '@/lib/financeBatchServer':{resolveFinanceBatchCharge:async()=>verified},
  '@/lib/whatsappApi':{sendWhatsAppTemplate:async input=>{captured=input;return {externalId:'fixture'}},sendWhatsAppText:()=>{throw Error('wrong send mode')}}
 });
 const result=await route.POST({json:async()=>({requestId,finance_charge:{installmentId:uuid},phone:'5500000000000',message:'spoof',template_name:'other'})});
 assert.equal(result.status,200);assert.equal(captured.to,verified.phone);assert.equal(captured.renderedBody,verified.message);assert.equal(captured.templateName,verified.templateName);assert.equal(captured.validateApproved,true);
});

test('bulk collection never treats a carried-over holiday or weekend installment as overdue prematurely',()=>{
 const carried=row('holiday','2026-12-31','atrasado');
 for(const date of ['2027-01-01','2027-01-02','2027-01-03']){
   assert.equal(batch.isBatchEligible(carried,'overdue',date),false);
   assert.equal(batch.isBatchEligible(carried,'reminder',date),true);
   assert.equal(batch.prepareBatchCharge(carried,'overdue',templates,context,date).ok,false);
 }
 assert.equal(batch.isBatchEligible(carried,'overdue','2027-01-04'),true);
});
