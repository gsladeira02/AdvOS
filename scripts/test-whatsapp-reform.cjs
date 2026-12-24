const {test}=require('node:test');const assert=require('node:assert/strict');const ts=require('typescript');const vm=require('node:vm');const fs=require('node:fs');
const source=ts.transpileModule(fs.readFileSync('src/lib/desktopNotifications.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
test('only official confirmed IDs create internal notices',()=>{const events=[];const exports={};const window={dispatchEvent:e=>events.push(e)};window.parent=window;vm.runInNewContext(source,{exports,window,CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail}}});for(const value of [{ok:true,message:{id:'local'}},{ok:true,externalId:'wamid.fake',localOnly:true},{ok:true,externalId:'wamid.fake',replayed:true},{ok:false,externalId:'wamid.fake'},{ok:true,externalId:'wamid.fake',message:{status:'failed'}}])exports.notifyWhatsAppSent(value,'Teste');assert.equal(events.length,0);exports.notifyWhatsAppSent({ok:true,externalId:'wamid.unverified'},'Teste');assert.equal(events.length,0);exports.notifyWhatsAppSent({ok:true,apiSent:true,externalId:'wamid.test'},'Teste');assert.equal(events.length,1);assert.equal(events[0].detail.text,'Mensagem enviada para Teste');assert.equal(exports.addNotice([events[0].detail],events[0].detail).length,1);});
test('reply sends Meta context and guards cross-conversation original',()=>{const s=fs.readFileSync('src/lib/whatsappApi.ts','utf8');assert.match(s,/context: \{ message_id: replyExternalId \}/);assert.match(s,/normalizeBrazilPhone\(originalConversation.phone\) !== to/);});
test('webhook guards status writes and never fills missing receipts with local time',()=>{const s=fs.readFileSync('src/app/api/webhooks/whatsapp/route.ts','utf8');assert.match(s,/admin\.rpc\('whatsapp_apply_receipt'/);assert.match(s,/p_event_at:eventAt/);assert.doesNotMatch(s,/status\.timestamp \|\| Date\.now/);});


function loadHistoryModule(){
  const compiled=ts.transpileModule(fs.readFileSync('src/lib/whatsappHistory.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  const exports={};vm.runInNewContext(compiled,{exports,require:()=>({enrichMessagesWithSenderProfiles:async(_admin,_firm,messages)=>messages})});return exports;
}
test('history cursor preserves fractional seconds and rejects filter injection',()=>{
  const {parseHistoryCursor,historySearchPattern}=loadHistoryModule();
  const id='7a7183bc-284d-42a5-91c0-94dc8d4ca733';
  const date='2026-12-18T12:00:00.123456+00:00';
  assert.equal(parseHistoryCursor(date+'|'+id).date,date);
  assert.throws(()=>parseHistoryCursor(date+'|'+id+',id.gt.0'));
  assert.throws(()=>parseHistoryCursor('2026-12-18|'+id));
  assert.equal(historySearchPattern('a%_b'),'%'+'a\\%\\_b'+'%');
});
test('history pagination uses tenant, conversation and personal hides; raw cursor includes hidden last row',async()=>{
  const {loadWhatsappHistory}=loadHistoryModule();
  const calls=[];
  const rows=Array.from({length:81},(_,i)=>({id:String(i),created_at:'2026-12-18T12:00:00.123456+00:00'}));
  const admin={from(table){const q={};for(const method of ['select','eq','is','order','limit','or','ilike','in'])q[method]=(...args)=>{calls.push([table,method,...args]);return q};q.then=resolve=>resolve({data:table==='whatsapp_messages'?rows:[{message_id:'79'}],error:null});return q;}};
  const result=await loadWhatsappHistory(admin,'firm','user','conversation','','recibo');
  assert.equal(result.messages.length,79);
  assert.equal(result.messages[0].id,'78');
  assert.equal(result.nextCursor,rows[79].created_at+'|79');
  assert.deepEqual(Array.from(result.excludedMessageIds),['79']);
  assert.ok(calls.some(c=>c.join('|')==='whatsapp_messages|eq|law_firm_id|firm'));
  assert.ok(calls.some(c=>c.join('|')==='whatsapp_messages|eq|conversation_id|conversation'));
  assert.ok(calls.some(c=>c.join('|')==='whatsapp_message_user_hides|eq|auth_user_id|user'));
});
test('two messages with identical content and timestamps remain independent unless IDs match',()=>{
  const thread=fs.readFileSync('src/components/WhatsappThread.tsx','utf8');
  const same=thread.slice(thread.indexOf('function sameMessage('),thread.indexOf('function isValidMp3File('));
  const compiled=ts.transpileModule(same+'\nexports.compare=sameMessage;', {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  const exports={};vm.runInNewContext(compiled,{exports});
  const first={id:'one',external_id:'wamid.one',body:'Olá',created_at:'2026-12-18T12:00:00Z'};
  assert.equal(exports.compare(first,{...first,id:'two',external_id:'wamid.two'}),false);
  assert.equal(exports.compare(first,{...first,id:'two'}),true);
});
test('duplicate inbound delivery relies on database uniqueness and increments unread only for new messages',()=>{
  const source=fs.readFileSync('src/app/api/webhooks/whatsapp/route.ts','utf8');
  assert.match(source,/error\.code !== '23505'/);
  assert.match(source,/savedInbound\.inserted \? await admin/);
});
test('personal preferences keep drafts separate from shared conversations and scope both reads and writes',()=>{
  const source=fs.readFileSync('src/app/api/whatsapp/preferences/route.ts','utf8');
  const sql=fs.readFileSync('supabase/v9_86_whatsapp_personal_preferences.sql','utf8');
  assert.match(source,/\.eq\('law_firm_id',profile.law_firm_id\)\.eq\('auth_user_id',session.user.id\)/);
  assert.match(source,/\.neq\('preference','draft'\)/);
  assert.match(sql,/primary key \(law_firm_id,auth_user_id,target_kind,target_id,preference\)/);
  assert.match(sql,/revoke all on public.whatsapp_personal_preferences from anon,authenticated/);
});
test('global search returns tenant-scoped messages, excludes hidden records and does not mark as read',()=>{
  const source=fs.readFileSync('src/app/api/whatsapp/search/route.ts','utf8');
  assert.match(source,/\.eq\('law_firm_id',profile.law_firm_id\)\.is\('deleted_at',null\)/);
  assert.match(source,/!hidden.has\(row.id\)/);
  assert.doesNotMatch(source,/unread_count|\.update\(/);
});
test('direct media reads and forwarding exclude hidden messages',()=>{
  const media=fs.readFileSync('src/app/api/whatsapp/media/[messageId]/route.ts','utf8');
  const forward=fs.readFileSync('src/app/api/whatsapp/messages/forward/route.ts','utf8');
  assert.match(media,/\.is\('deleted_at',null\)/);
  assert.match(media,/whatsapp_message_user_hides/);
  assert.match(forward,/whatsapp_message_user_hides/);
});
test('official send validates recipient-client relationship before network call',()=>{
  const source=fs.readFileSync('src/lib/whatsappApi.ts','utf8');
  const send=source.slice(source.indexOf('export async function sendWhatsAppText'),source.indexOf('export async function sendWhatsAppTemplate'));
  assert.ok(send.indexOf('await assertWhatsappRecipientClient')<send.indexOf('await fetch(endpoint'));
  assert.match(source,/\.eq\('law_firm_id',lawFirmId\)\.eq\('id',clientId\)/);
});

test('scheduler uses actual inbound Meta time, with strict 24 hour boundary',()=>{
 const compiled=ts.transpileModule(fs.readFileSync('src/lib/whatsappScheduling.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 const exports={};vm.runInNewContext(compiled,{exports});
 const now=Date.parse('2026-12-18T12:00:00Z');
 assert.equal(exports.inCustomerCareWindow((now-3600000)/1000,now),true);
 assert.equal(exports.inCustomerCareWindow((now-86400000)/1000,now),false);
 assert.equal(exports.inCustomerCareWindow(undefined,now),false);
 assert.equal(exports.inCustomerCareWindow((now+1000)/1000,now),false);
 assert.equal(exports.parseScheduleDate('2026-12-18T10:00:00-03:00',now),'2026-12-18T13:00:00.000Z');
 assert.throws(()=>exports.parseScheduleDate('2026-12-18T10:00:00',now));
 assert.throws(()=>exports.validateScheduledText('Olá {{1}}'));
});
test('worker claims atomically and does not requeue ambiguous sends',()=>{
 const worker=fs.readFileSync('src/app/api/whatsapp/scheduled/dispatch/route.ts','utf8');
 const sql=fs.readFileSync('supabase/v9_87_whatsapp_scheduling_receipts.sql','utf8');
 assert.match(sql,/for update skip locked/i);
 assert.match(worker,/timingSafeEqual/);
 assert.match(worker,/state:'uncertain'/);
 assert.match(worker,/inCustomerCareWindow\(row.raw_payload\?\.timestamp\)/);
 assert.match(worker,/validateApproved:true/);
 assert.doesNotMatch(worker,/state:'queued'/);
});

test('client panel scopes financial records and validates message visibility before linking',()=>{
 const route=fs.readFileSync('src/app/api/whatsapp/client-panel/route.ts','utf8');
 assert.match(route,/\.eq\('financial_contracts\.law_firm_id',firm\)\.eq\('financial_contracts\.client_id',client\)/);
 assert.match(route,/\.eq\('law_firm_id',firm\)\.eq\('client_id',client\)\.eq\('id',id\)/);
 assert.match(route,/whatsapp_message_user_hides/);
 assert.match(route,/await assertTarget\(admin,firm,conversation.client_id,kind,targetId\)/);
 assert.match(route,/source:'whatsapp',related_entity:'whatsapp_conversation'/);
 assert.doesNotMatch(route,/from\('financial_installments'\)\.(insert|update|delete)/);
});
test('ambiguous media dispatch does not remove the stored attachment, and partial forwards are not automatically retried',()=>{
 const media=fs.readFileSync('src/app/api/whatsapp/send-media/route.ts','utf8');
 const forward=fs.readFileSync('src/app/api/whatsapp/messages/forward/route.ts','utf8');
 assert.match(media,/reserveWhatsappRequest/);
 assert.match(media,/if\(!dispatched\|\|error instanceof MetaSendRejectedError\)await admin\.storage/);
 assert.match(forward,/sentCount===0&&\(!dispatched/);
 assert.match(forward,/finishWhatsappRequest\(reservation,retryAllowed\?'rejected':'uncertain'\)/);
});
test('scheduler authenticates signed current timestamps without exposing the secret',()=>{
 const worker=fs.readFileSync('src/app/api/whatsapp/scheduled/dispatch/route.ts','utf8');
 const code=worker.slice(worker.indexOf('function authorized('),worker.indexOf('export async function POST'));
 const compiled=ts.transpileModule(code+'\nexports.authorized=authorized;',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 const {createHmac,timingSafeEqual}=require('node:crypto'),secret='fixture-secret-only-12345678901234567890',exports={};
 vm.runInNewContext(compiled,{exports,Buffer,createHmac,timingSafeEqual,schedulerConfigured:()=>true,process:{env:{WHATSAPP_SCHEDULER_SECRET:secret}}});
 const tsNow=String(Math.floor(Date.now()/1000)),old=String(Number(tsNow)-120);
 const signature=timestamp=>createHmac('sha256',secret).update('advos-whatsapp-schedule:'+timestamp).digest('hex');
 const req=(timestamp,sig)=>({headers:{get:key=>key==='x-advos-timestamp'?timestamp:sig}});
 assert.equal(exports.authorized(req(tsNow,signature(tsNow))),true);
 assert.equal(exports.authorized(req(old,signature(old))),false);
 assert.equal(exports.authorized(req(tsNow,'0'.repeat(64))),false);
});
