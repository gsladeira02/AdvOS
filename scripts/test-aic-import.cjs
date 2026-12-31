const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function load(path) {
  if (process.features.typescript) return require('../' + path);
  const ts = require('typescript');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Date, Map, Set });
  return exports;
}
const { parseAicRows, planAicImport, aicDate, validAicCpf } = load('src/lib/aicImport.ts');
const { strongGroups, clientKeys, clientGroupIsSafe, paymentKeys, paymentGroupIsSafe, preferredPayment } = load('src/lib/importDedupe.ts');
const header = ['NomeAutor1','Estado_Civil_Autor','Profissao_Autor','RGAutor1','UF_RGAutor1','CPFAutor1','EnderecoAutor1','TelefoneAutor','EmailAutor','Local','Data','ValorTotalHonorarios','NumeroParcelas'];
const row = ['CLIENTE DE TESTE','Solteiro','Professor','123456 SSP','ES','529.982.247-25','Rua de Teste, 1, Vila Velha/ES, CEP 29100-000','(27) 99999-9999','teste@example.invalid','Vila Velha/ES','15/12/2026','R$ 2.500,00',3];

test('maps AIC contract fields and rejects invalid dates and CPF', () => {
  const invalid = [...row]; invalid[5] = '123.456.789-00';
  const p = parseAicRows([header,row,invalid]);
  assert.equal(p.total,2); assert.equal(p.ignored,1); assert.equal(p.rows.length,1);
  const a = p.rows[0].fields;
  assert.equal(a.name,'Cliente de Teste'); assert.equal(a.doc,'52998224725');
  assert.equal(a.city,'Vila Velha'); assert.equal(a.state,'ES'); assert.equal(a.postal_code,'29100000');
  assert.equal(a.contract_signed_on,'2026-12-15'); assert.equal(a.contract_total_amount,2500); assert.equal(a.contract_installment_count,3);
  assert.equal(a.rg,'123456 SSP'); assert.equal(a.profession,'Professor'); assert.equal(a.civil_status,'Solteiro');
  assert.equal(aicDate('20/10/0206'),undefined); assert.equal(aicDate('31/02/2026'),undefined);
  assert.equal(aicDate(46271),'2026-09-06'); assert.equal(validAicCpf('00000000000'),null);
});
test('fills missing fields and leaves existing fields intact by default', () => {
  const parsed = parseAicRows([header,row]);
  const plan = planAicImport(parsed.rows,[{id:'old',name:'Cliente de Teste',doc:'52998224725',email:'existing@example.invalid'}],{createMissing:false,overwrite:false});
  assert.equal(plan.plans.length,1); assert.equal(plan.plans[0].id,'old');
  assert.equal(plan.plans[0].fields.email,undefined); assert.equal(plan.plans[0].fields.contract_total_amount,2500);
  const replaced = planAicImport(parsed.rows,[{id:'old',name:'Cliente de Teste',doc:'52998224725',email:'existing@example.invalid'}],{createMissing:false,overwrite:true});
  assert.equal(replaced.plans[0].fields.email,'teste@example.invalid');
});
test('does not create historical clients unless requested or mix contracts with different dates',()=>{
  const p=parseAicRows([header,row]);
  assert.equal(planAicImport(p.rows,[],{createMissing:false,overwrite:false}).plans.length,0);
  assert.equal(planAicImport(p.rows,[],{createMissing:true,overwrite:false}).plans.length,1);
  const plan=planAicImport(p.rows,[{id:'old',name:'Cliente de Teste',doc:'52998224725',contract_signed_on:'2025-01-01'}],{createMissing:false,overwrite:false});
  assert.equal(plan.plans[0].fields.contract_total_amount,undefined);
});
test('does not assume the signing location is the domicile when address conflicts',()=>{
  const conflict=[...row]; conflict[6]='Rua de Teste, nº 1, Vitória/ES, CEP 29000-000';
  const p=parseAicRows([header,conflict]);
  assert.equal(p.rows[0].fields.city,undefined); assert.equal(p.rows[0].fields.state,undefined);
  assert.match(p.issues[0].message,/divergem/);
});
test('repeated CPF chooses the latest matching contract and never creates duplicate clients',()=>{
  const older=[...row];older[10]='15/01/2025';older[11]=1000;
  const p=parseAicRows([header,older,row]);
  const plan=planAicImport(p.rows,[],{createMissing:true,overwrite:false});
  assert.equal(plan.plans.length,1);assert.equal(plan.plans[0].fields.contract_total_amount,2500);assert.equal(plan.ignored,1);
  const existing=planAicImport(p.rows,[{id:'old',name:'Cliente de Teste',doc:'52998224725',contract_signed_on:'2025-01-15'}],{createMissing:false,overwrite:false});
  assert.equal(existing.plans[0].fields.contract_total_amount,1000);
});
test('conflicting identity bridge is never automatically merged',()=>{
  const rows=[{id:'a',name:'Pessoa',doc:'52998224725',asaas_customer_id:'X'},{id:'b',name:'Pessoa',doc:'52998224725',asaas_customer_id:'Y'},{id:'c',name:'Pessoa',doc:'11144477735',asaas_customer_id:'Y'}];
  const groups=strongGroups(rows,clientKeys);
  assert.equal(groups.length,1);assert.equal(clientGroupIsSafe(groups[0]),false);
  assert.equal(strongGroups([{id:'a',doc:'12345678900'},{id:'b',doc:'12345678900'}],clientKeys).length,0);
});
test('duplicate payments retain confirmation and reject conflicting identities, amounts or dates',()=>{
  const base={external_id:'external',import_key:'key',amount:625,due_date:'2026-12-20'};
  const rows=[{...base,id:'paid',status:'pago',paid_at:'2026-12-20',created_at:'2026-12-20'},{...base,id:'later',status:'pendente',created_at:'2026-12-21'}];
  const groups=strongGroups(rows,paymentKeys);
  assert.equal(groups.length,1);assert.equal(preferredPayment(groups[0]).id,'paid');assert.equal(paymentGroupIsSafe(groups[0]),true);
  assert.equal(paymentGroupIsSafe([rows[0],{...rows[1],amount:620}]),false);
  assert.equal(paymentGroupIsSafe([rows[0],{...rows[1],external_id:'different'}]),false);
  assert.equal(paymentGroupIsSafe([rows[0],{...rows[1],status:'cancelado'}]),false);
});

test('AIC replacement updates valid populated fields, fills blanks, preserves absent values',()=>{
  const missing=[...row];
  missing[2]=''; missing[8]=''; // No profession/email in spreadsheet, must preserve existing.
  const p=parseAicRows([header,missing]);
  const existing={id:'old',name:'Cliente de Teste',doc:'52998224725',civil_status:'Casado',profession:'Motorista',email:'keep@example.invalid',contract_signed_on:'2025-01-01',contract_total_amount:1500,contract_installment_count:null};
  const result=planAicImport(p.rows,[existing],{createMissing:false,overwrite:true});
  const f=result.plans[0].fields;
  assert.equal(f.civil_status,'Solteiro');
  assert.equal(f.contract_signed_on,'2026-12-15');
  assert.equal(f.contract_total_amount,2500);
  assert.equal(f.contract_installment_count,3);
  assert.equal(f.profession,undefined); assert.equal(f.email,undefined);
});
test('AIC middleware accepts actual workbook-sized requests without loosening other endpoints',()=>{
  const {AIC_MAX_FILE_BYTES,AIC_MAX_REQUEST_BYTES,maxMutationBodyBytes}=load('src/lib/importLimits.ts');
  assert.equal(AIC_MAX_FILE_BYTES,4*1024*1024);
  assert.equal(maxMutationBodyBytes('/api/aic/import'),AIC_MAX_REQUEST_BYTES);
  assert.ok(maxMutationBodyBytes('/api/aic/import')>2757842+1024);
  assert.equal(maxMutationBodyBytes('/api/asaas/import'),12*1024*1024);
  assert.equal(maxMutationBodyBytes('/api/executions/history'),2*1024*1024);
});
