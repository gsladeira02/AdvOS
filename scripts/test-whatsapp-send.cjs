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

