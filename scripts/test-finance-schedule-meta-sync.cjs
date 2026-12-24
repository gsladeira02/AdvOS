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
test('late fees accrue only after due date, in cents, without compounding or repeating the fine',()=>{
 const row={amount:1000,due_date:'2026-11-24',status:'atrasado',late_interest_monthly_pct:2,late_fine_type:'percent',late_fine_value:5};
 assert.equal(finance.chargeBreakdown(row,'2026-11-24').total,1000);
 let v=finance.chargeBreakdown(row,'2026-12-24');assert.equal(v.interest,20);assert.equal(v.fine,50);assert.equal(v.total,1070);
 v=finance.chargeBreakdown({...row,late_fine_type:'fixed',late_fine_value:25},'2026-12-09');assert.equal(v.interest,10);assert.equal(v.fine,25);assert.equal(v.total,1035);
 assert.equal(finance.chargeBreakdown({...row,status:'pago',paid_at:'2026-12-09'},'2027-12-24').total,1060);
 assert.equal(finance.chargeBreakdown({...row,due_date:'2027-01-01'},'2026-12-24').total,1000);
 assert.equal(finance.chargeBreakdown({...row,status:'cancelado'},'2026-12-24').total,1000);
 assert.equal(finance.chargeBreakdown({...row,provider:'asaas',external_id:'pay_test'},'2026-12-24').total,1000);
 assert.throws(()=>finance.lateFeeSettings({late_interest_monthly_pct:-1}));
 assert.throws(()=>finance.lateFeeSettings({late_fine_type:'percent',late_fine_value:101}));
 assert.throws(()=>finance.lateFeeSettings({late_fine_type:'fixed',late_fine_value:''}));
});
test('Asaas receives explicit fees, including removal, and omitted provider fields are preserved',()=>{
 const unset=finance.lateFeeSettings({});assert.equal(JSON.stringify(finance.asaasLateFeePayload(unset)),'{}');
 const fees=finance.lateFeeSettings({late_interest_monthly_pct:2,late_fine_type:'fixed',late_fine_value:20});
 assert.equal(JSON.stringify(finance.asaasLateFeePayload(fees)),JSON.stringify({interest:{value:2},fine:{value:20,type:'FIXED'}}));
 assert.equal(JSON.stringify(finance.asaasLateFeePayload(unset,fees)),JSON.stringify({interest:{value:0},fine:{value:0,type:'FIXED'}}));
 assert.equal(JSON.stringify(finance.providerLateFees({status:'PENDING'})),'{}');
 assert.equal(JSON.stringify(finance.providerLateFees({interest:{value:3},fine:{value:5,type:'PERCENTAGE'}})),JSON.stringify({late_interest_monthly_pct:3,late_fine_type:'percent',late_fine_value:5}));
});

test('the approved four-variable overdue model syncs from scratch and API name casing uses the current linked client',()=>{
 const remote={name:'cobranca_vencida',status:'APPROVED',components:[{type:'BODY',text:'Olá, {{1}}! Sou {{2}}. Vencimento: {{3}}. Valor: {{4}}.'}]};
 const mapped=metaRules.metaMapping(remote);assert.equal(mapped.ready,true);assert.equal(mapped.body,'Olá, {{primeiro_nome}}! Sou {{usuario}}. Vencimento: {{vencimento}}. Valor: {{valor}}.');
 const result=metaRules.normalizeMetaClientParameters(remote,['JOÃO','Gabriel','10/12/2026','R$ 350,00'],undefined,'MARIA DOS SANTOS');
 assert.equal(JSON.stringify(result.parameters),JSON.stringify(['Maria','Gabriel','10/12/2026','R$ 350,00']));assert.match(result.body,/Olá, Maria!/);
 const unknown={name:'nao_mapeado',components:[{type:'BODY',text:'Código {{1}}'}]};assert.equal(metaRules.normalizeMetaClientParameters(unknown,['ABC123']).parameters[0],'ABC123');
 const full={name:'custom',components:[{type:'BODY',text:'Olá {{cliente}}, cota {{valor}}'}]};assert.equal(metaRules.normalizeMetaClientParameters(full,['JOÃO DA SILVA','R$ 1,00']).parameters[0],'João da Silva');
});

test('official API payload and saved history use the normalized current client name, not stale uppercase input',async()=>{
 const remote={name:'cobranca_vencida',status:'APPROVED',language:'pt_BR',components:[{type:'BODY',text:'Olá, {{1}}! Sou {{2}}. Vencimento: {{3}}. Valor: {{4}}.'}]};
 const posts=[],saved=[],client={id:'client',phone:'5527999999999',name:'JOÃO DA SILVA'};
 function query(table){let insert;const q={select(){return q;},eq(){return q;},limit(){return q;},update(){return q;},insert(row){insert=row;saved.push(row);return q;},maybeSingle(){return Promise.resolve({data:table==='clients'?client:table==='integration_settings'?{enabled:true,api_token:'fixture',api_base_url:'https://graph.facebook.com/v26.0',raw_settings:{phone_number_id:'123',waba_id:'456'}}:{id:'conversation',client_id:client.id},error:null});},single(){return Promise.resolve({data:{id:'message',...insert},error:null});},then(resolve){return Promise.resolve({error:null}).then(resolve);}};return q;}
 const api={};const deps={'@/lib/supabase/admin':{createAdminSupabase:()=>({from:query})},'@/lib/integrations':{safeIntegrationBaseUrl:(_provider,_env,url)=>url},'@/lib/whatsapp':{normalizeBrazilPhone:value=>value},'@/lib/metaTemplateValidation':validation,'@/lib/metaTemplateSyncRules':metaRules};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/whatsappApi.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:api,require:k=>deps[k],Date,URLSearchParams,process:{env:{}},fetch:async(url,options)=>{if(options.method==='POST'){posts.push(JSON.parse(options.body));return {ok:true,json:async()=>({messages:[{id:'wamid.test',message_status:'accepted'}]})};}return {ok:true,json:async()=>({data:[remote]})};}});
 const result=await api.sendWhatsAppTemplate({lawFirmId:'firm',clientId:client.id,to:client.phone,templateName:remote.name,language:'pt_BR',parameters:['JOÃO','Gabriel','10/12/2026','R$ 350,00'],renderedBody:'Olá, JOÃO!',validateApproved:true});
 assert.equal(result.apiSent,true);assert.equal(posts.length,1);assert.equal(JSON.stringify(posts[0].template.components[0].parameters.map(p=>p.text)),JSON.stringify(['João','Gabriel','10/12/2026','R$ 350,00']));
 assert.match(saved[0].body,/Olá, João!/);assert.equal(saved[0].raw_payload.advos_template_parameters[0],'João');
});

test('standard interest and one-time fine for open installments, totals in exact cents',()=>{
 const row={amount:1000,due_date:'2026-11-24',status:'atrasado',...finance.DEFAULT_LATE_FEES};
 const today='2026-12-24';
 const late=finance.chargeBreakdown(row,today);
 assert.equal(late.days,30);assert.equal(late.principal,1000);assert.equal(late.interest,50);assert.equal(late.fine,100);assert.equal(late.total,1150);
 assert.equal(finance.chargeBreakdown(row,'2027-01-23').total,1200);
 const future={...row,due_date:'2026-12-25',status:'pendente'};
 assert.equal(finance.chargeBreakdown(future,today).total,1000);
 assert.equal(finance.chargeBreakdown({...row,due_date:today},today).total,1000);
 assert.equal(finance.chargeBreakdown({...row,status:'pago',paid_at:'2026-12-09'},today).total,1125);
 const totals=finance.chargeTotals([row,future,{...row,amount:.01},{...row,amount:.01}],today);
 assert.equal(totals.principal,2000.02);assert.equal(totals.interest,50);assert.equal(totals.fine,100);assert.equal(totals.total,2150.02);
 assert.equal(JSON.stringify(finance.asaasLateFeePayload(finance.DEFAULT_LATE_FEES)),JSON.stringify({interest:{value:5},fine:{value:10,type:'PERCENTAGE'}}));
});
