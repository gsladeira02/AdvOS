const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const ts=require('typescript');
const vm=require('node:vm');
const source=ts.transpileModule(readFileSync('src/app/api/whatsapp/send/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
function setup(fail){
 const calls=[];const exports={};
 class SecurityError extends Error{}
 const dependencies={
  'node:crypto':require('node:crypto'),
  'next/server':{NextResponse:{json:(data,{status=200}={})=>({data,status})}},
  '@/lib/current':{getCurrentProfile:async()=>({session:{user:{id:'test-user'}},profile:{law_firm_id:'test-firm'}})},
  '@/lib/security':{readJsonBody:async req=>req.json(),SecurityError,enforceRateLimit:async()=>{},publicErrorMessage:e=>e.message},
  '@/lib/supabase/admin':{createAdminSupabase:()=>({})},
  '@/lib/whatsappApi':{
   sendWhatsAppTemplate:async input=>{calls.push(input);if(fail)throw new Error('Parâmetros rejeitados');return {externalId:'mock-message'}},
   sendWhatsAppText:async input=>{calls.push(input);if(fail)throw new Error('Envio rejeitado');return {externalId:'mock-text'}},
  }
 };
 vm.runInNewContext(source,{exports,AbortSignal,require:key=>dependencies[key],console:{error(){}}});
 return {calls,exports};
}
test('approved template route preserves parameter order and requires validation',async()=>{
 const s=setup(false);const parameters=['Cliente','Usuário','18/12/2026','R$ 250,00','2/5'];
 const r=await s.exports.POST({json:async()=>({phone:'550000000000',mode:'template',template_name:'cobranca_vencida',template_parameters:parameters})});
 assert.equal(r.status,200);assert.equal(r.data.ok,true);assert.equal(s.calls[0].validateApproved,true);assert.deepEqual(Array.from(s.calls[0].parameters),parameters);
});
test('provider rejection never results in success confirmation',async()=>{
 const s=setup(true);const r=await s.exports.POST({json:async()=>({phone:'550000000000',message:'Teste'})});assert.equal(r.status,400);assert.equal(r.data.ok,false);assert.equal(r.data.error,'Envio rejeitado');
});

test('same persisted send request returns existing confirmation without calling Meta twice',async()=>{
 const exports={},calls=[],ledger=new Map(),message={id:'msg',status:'sent'};
 const key='00000000-0000-4000-8000-000000000009';
 function builder(table){
  let action='',payload;const filters={};const q={
   insert(row){action='insert';payload=row;return q},update(row){action='update';payload=row;return q},select(){if(!action)action='select';return q},
   eq(k,v){filters[k]=v;return q},maybeSingle(){return q},
   then(resolve){
    if(table==='whatsapp_messages')return resolve({data:message,error:null});
    const id=payload?.request_id||filters.request_id;
    if(action==='insert'){if(ledger.has(id))return resolve({error:{code:'23505'}});ledger.set(id,{...payload,state:'dispatching'});return resolve({error:null});}
    if(action==='update'){Object.assign(ledger.get(id),payload);return resolve({error:null});}
    return resolve({data:ledger.get(id),error:null});
   }
  };return q;
 }
 class SecurityError extends Error{constructor(message,status){super(message);this.status=status;}}
 class MetaSendRejectedError extends Error{}
 const dependencies={'next/server':{NextResponse:{json:(data,{status=200}={})=>({data,status})}},'node:crypto':require('node:crypto'),
  '@/lib/current':{getCurrentProfile:async()=>({session:{user:{id:'test-user'}},profile:{law_firm_id:'test-firm'}})},
  '@/lib/security':{readJsonBody:async req=>req.json(),SecurityError,enforceRateLimit:async()=>{},publicErrorMessage:e=>e.message},
  '@/lib/supabase/admin':{createAdminSupabase:()=>({from:builder})},
  '@/lib/whatsappApi':{MetaSendRejectedError,sendWhatsAppText:async input=>{calls.push(input);input.dispatch.beforeDispatch();return {externalId:'wamid.test',conversationId:'conv',message,payload:{messages:[{id:'wamid.test'}]}}}}
 };
 vm.runInNewContext(source,{exports,AbortSignal,require:key=>dependencies[key],console:{error(){}}});
 const req={json:async()=>({phone:'550000000000',message:'Teste',requestId:key})};
 const first=await exports.POST(req),second=await exports.POST(req);
 assert.equal(first.status,200);assert.equal(second.status,200);assert.equal(second.data.replayed,true);assert.equal(calls.length,1);
 const mismatch=await exports.POST({json:async()=>({phone:'550000000000',message:'Outra',requestId:key})});
 assert.equal(mismatch.status,409);assert.equal(calls.length,1);
});
