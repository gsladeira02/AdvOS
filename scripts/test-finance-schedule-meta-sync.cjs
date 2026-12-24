const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
function load(file,deps={}){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:k=>deps[k],Date,Intl,URLSearchParams,AbortSignal});return exports;}
const finance=load('src/lib/financeSchedule.ts');
const validation=load('src/lib/metaTemplateValidation.ts');
const messages=load('src/lib/messageTemplates.ts',{'./utils':{}});
const metaRules=load('src/lib/metaTemplateSyncRules.ts',{'./metaTemplateValidation':validation,'./messageTemplates':messages});
const sync=load('src/lib/metaTemplateSync.ts',{'@/lib/metaTemplateSyncRules':metaRules,'node:crypto':require('node:crypto')});
const availability=load('src/lib/metaTemplateAvailability.ts');
test('pending, paused, blocked and manually disabled Meta models cannot be sent; approval restores availability',()=>{assert.equal(availability.templateAvailable({active:true,meta_template_name:'a',meta_sync_status:'PENDING'}),false);assert.equal(availability.templateAvailable({active:true,meta_template_name:'a',meta_sync_status:'PAUSED'}),false);assert.equal(availability.templateAvailable({active:true,meta_template_name:'a',meta_sync_status:'APPROVED',meta_sync_ready:false}),false);assert.equal(availability.templateAvailable({active:false,meta_template_name:'a',meta_sync_status:'APPROVED'}),false);assert.equal(availability.templateAvailable({active:true,meta_template_name:'a',meta_sync_status:'APPROVED'}),true);});
test('monthly installments preserve original day after shorter months and distribute cents exactly',()=>{
  const rows=finance.installmentSchedule('100.01',3,'2027-01-31','monthly',30);
  assert.equal(JSON.stringify(rows.map(r=>r.due_date)),JSON.stringify(['2027-01-31','2027-02-28','2027-03-31']));
  assert.equal(rows.reduce((n,r)=>n+Math.round(r.amount*100),0),10001);
  assert.equal(finance.installmentSchedule('20',2,'2028-01-31','monthly',30)[1].due_date,'2028-02-29');
});
test('custom interval is exact and validates input',()=>{
  assert.equal(finance.installmentSchedule(100,3,'2026-12-24','interval',15)[2].due_date,'2027-01-23');
  assert.throws(()=>finance.installmentSchedule(100,0,'2027-01-01','monthly',30));
  assert.throws(()=>finance.installmentSchedule(100,2,'2027-02-30','monthly',30));
  assert.throws(()=>finance.installmentSchedule(100,2,'2027-01-01','interval',0));
});
test('status follows Sao Paulo date, rejects manually reversing overdue, and accepts rescheduling',()=>{
  assert.equal(finance.todayBrazil(new Date('2026-12-24T02:59:59Z')),'2026-12-23');
  const today='2026-12-24';
  assert.equal(finance.financialStatus('pendente','2026-12-23',undefined,today),'atrasado');
  assert.equal(finance.allowedFinancialStatus('pendente','2026-12-23','atrasado',today),false);
  assert.equal(finance.allowedFinancialStatus('atrasado','2026-12-25','pendente',today),false);
  assert.equal(finance.financialStatus('atrasado','2026-12-25','atrasado',today),'pendente');
  assert.equal(finance.financialStatus('pendente','2026-12-24',undefined,today),'pendente');
  assert.equal(finance.financialStatus('pago','2026-12-23','atrasado',today),'pago');
});
test('Meta mapping uses explicit named order, never guesses unfamiliar positional parameters',()=>{
  const make=(name,text,extra=[])=>({name,components:[{type:'BODY',text},...extra]});
  assert.equal(metaRules.metaMapping(make('novo','Olá {{1}}, valor {{2}}')).ready,false);
  assert.equal(metaRules.metaMapping(make('novo','Olá {{1}}, valor {{2}}'),{body:'Olá {{primeiro_nome}}, valor {{valor}}'}).body,'Olá {{primeiro_nome}}, valor {{valor}}');
  assert.equal(metaRules.metaMapping(make('novo','Olá {{primeiro_nome}}')).ready,true);
  assert.equal(metaRules.metaMapping(make('novo','Olá {{desconhecido}}')).ready,false);
  assert.equal(metaRules.metaMapping(make('novo','Olá',[{type:'HEADER',format:'IMAGE'}])).ready,false);
});
test('Meta catalog pagination uses trusted endpoint and aborts incomplete reads',async()=>{
  const requests=[];const config={baseUrl:'https://graph.facebook.com/v26.0',wabaId:'123',token:'fixture'};
  const result=await sync.fetchMetaTemplates(config,async url=>{requests.push(url);return{ok:true,json:async()=>requests.length===1?{data:[{name:'a',language:'pt_BR',status:'APPROVED'}],paging:{next:'https://untrusted.invalid',cursors:{after:'next'}}}:{data:[{name:'b',language:'pt_BR',status:'APPROVED'}]}}});
  assert.equal(result.length,2);assert.match(requests[1],/^https:\/\/graph\.facebook\.com\/v26\.0\/123\/message_templates\?/);assert.match(requests[1],/after=next/);
  await assert.rejects(()=>sync.fetchMetaTemplates(config,async()=>({ok:false,json:async()=>({})})));
});
