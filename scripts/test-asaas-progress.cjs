const {test}=require('node:test');
const assert=require('node:assert/strict');
const ts=require('typescript'),vm=require('node:vm'),fs=require('node:fs');
const exportsObj={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/asaasProgress.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsObj,TextEncoder,ReadableStream,Response,URL,Date});
const {asaasProgressResponse}=exportsObj;
const endpoint='https://adv.example/api/asaas/import';
const result='/app/integracoes/asaas/importar?ok=1';
test('import streams actual server stages and a relative redirect',async()=>{
  const response=await asaasProgressResponse(new Request(endpoint,{headers:{Accept:'application/x-ndjson'}}),async report=>{
    report({stage:'Lendo planilha'});
    report({stage:'Importando linhas',completed:0,total:2});
    report({stage:'Importando linhas',completed:2,total:2});
    return Response.redirect(new URL(result,endpoint),303);
  });
  assert.match(response.headers.get('content-type'),/application\/x-ndjson/);
  const events=(await response.text()).trim().split('\n').map(JSON.parse);
  assert.equal(events[1].completed,0);assert.equal(events[2].completed,2);assert.equal(events[2].total,2);
  assert.deepEqual(events[3],{type:'result',location:result});
});
test('normal forms retain 303 redirect and failures never claim completion',async()=>{
  const legacy=await asaasProgressResponse(new Request(endpoint),async()=>Response.redirect(new URL(result,endpoint),303));
  assert.equal(legacy.status,303);
  const streamed=await asaasProgressResponse(new Request(endpoint,{headers:{Accept:'application/x-ndjson'}}),async()=>{throw new Error('internal');});
  assert.equal(JSON.parse((await streamed.text()).trim()).type,'error');
});
