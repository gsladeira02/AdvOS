const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function load(path) {
  if (process.features.typescript) return require('../' + path);
  const ts = require('typescript');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Date, Map, Set });
  return exports;
}
const {pendingExecutionClients}=load('src/lib/executionShared.ts');
test('pending list hides generated and manually recorded clients, regardless of protocol status',()=>{
  const clients=[{id:'a'},{id:'b'},{id:'c'},{id:'d'}];
  const history=[{client_id:'a',protocolled_at:null},{client_id:'c',protocolled_at:'2026-12-31'},{client_id:'d',last_generated_at:null}];
  assert.deepEqual(pendingExecutionClients(clients,history).map(x=>x.id),['b']);
});
test('historic deleted client records do not hide active unrelated clients',()=>{
  const clients=[{id:'a'},{id:'b'}];
  const history=[{client_id:null},{client_id:'gone'}];
  assert.deepEqual(pendingExecutionClients(clients,history).map(x=>x.id),['a','b']);
});
test('generated client is excluded immediately, including when a repeated generation occurs',()=>{
  const clients=[{id:'a'},{id:'b'}];
  const records=[{client_id:'b'},{client_id:'b'}];
  assert.deepEqual(pendingExecutionClients(clients,records).map(x=>x.id),['a']);
  assert.deepEqual(pendingExecutionClients(clients,[]).map(x=>x.id),['a','b']);
});

const {sortExecutionHistory}=load('src/lib/executionShared.ts');
test('history can sort by client, generation date, value, comarca and protocol in both directions',()=>{
  const entries=[
    {id:'a',client_name:'Álvaro',comarca:'Vitória/ES',last_generated_at:'2026-12-30T12:00:00-03:00',last_total_cents:'900',protocolled_at:null},
    {id:'b',client_name:'Bruna',comarca:'Cariacica/ES',last_generated_at:'2026-11-14T12:00:00-03:00',last_total_cents:1500,protocolled_at:'2026-12-31T12:00:00-03:00'},
    {id:'c',client_name:'Carlos',comarca:null,last_generated_at:null,last_total_cents:null,protocolled_at:null},
  ];
  const order=(key,dir)=>sortExecutionHistory(entries,key,dir).map(r=>r.id);
  assert.deepEqual(order('client','asc'),['a','b','c']);
  assert.deepEqual(order('client','desc'),['c','b','a']);
  assert.deepEqual(order('generated','asc'),['b','a','c']);
  assert.deepEqual(order('generated','desc'),['a','b','c']);
  assert.deepEqual(order('total','asc'),['a','b','c']);
  assert.deepEqual(order('total','desc'),['b','a','c']);
  assert.deepEqual(order('comarca','asc'),['b','a','c']);
  assert.deepEqual(order('comarca','desc'),['a','b','c']);
  assert.deepEqual(order('protocol','asc'),['a','c','b']);
  assert.deepEqual(order('protocol','desc'),['b','a','c']);
  assert.deepEqual(entries.map(r=>r.id),['a','b','c']); // source unchanged
});

const {parseExecutionReceiptAmount,isExecutionReceiptDate,executionReceiptBalance}=load('src/lib/executionShared.ts');
test('receipt values accept Brazilian decimals and reject invalid, zero and negative payments',()=>{
  assert.equal(parseExecutionReceiptAmount('1.234,56'),123456);
  assert.equal(parseExecutionReceiptAmount('1234,56'),123456);
  assert.equal(parseExecutionReceiptAmount('1234.56'),123456);
  assert.equal(parseExecutionReceiptAmount('R$ 500,5'),50050);
  assert.equal(parseExecutionReceiptAmount('1.250'),125000);
  for(const value of ['','0','-20,00','100,001','1,2,3','abc','1000000001'])
    assert.equal(parseExecutionReceiptAmount(value),null,value);
});
test('receipt date must be real and no later than today',()=>{
  assert.equal(isExecutionReceiptDate('2026-12-31','2026-12-31'),true);
  assert.equal(isExecutionReceiptDate('2024-02-29','2026-12-31'),true);
  assert.equal(isExecutionReceiptDate('2026-02-29','2026-12-31'),false);
  assert.equal(isExecutionReceiptDate('2027-01-01','2026-12-31'),false);
  assert.equal(isExecutionReceiptDate('2026-13-05','2026-12-31'),false);
});
test('partial, full and excess receipts show the correct outstanding balance without negative amounts',()=>{
  assert.equal(executionReceiptBalance('400000',0).remaining,400000);
  assert.equal(executionReceiptBalance('400000',100000+50000).remaining,250000);
  assert.equal(executionReceiptBalance(400000,400000).remaining,0);
  const excess=executionReceiptBalance(400000,450000);
  assert.equal(excess.remaining,0);assert.equal(excess.excess,50000);
  assert.equal(executionReceiptBalance(null,100000).remaining,null);
});
test('received and outstanding balances can be sorted numerically, unknown balances last',()=>{
  const rows=[
    {id:'a',client_name:'A',last_total_cents:50000},
    {id:'b',client_name:'B',last_total_cents:60000},
    {id:'c',client_name:'C',last_total_cents:null},
  ];
  const receipts={a:10000,b:50000,c:20000};
  const sort=(key,dir)=>sortExecutionHistory(rows,key,dir,x=>x.client_name,x=>receipts[x.id]).map(x=>x.id);
  assert.deepEqual(sort('received','desc'),['b','c','a']);
  assert.deepEqual(sort('remaining','asc'),['b','a','c']);
  assert.deepEqual(sort('remaining','desc'),['a','b','c']);
});

const {executionHistoryStage}=load('src/lib/executionShared.ts');
test('history status reflects successful receipt stages and preserves manual protocol independently',()=>{
  const generated={last_total_cents:400000,protocolled_at:null};
  const protocolled={...generated,protocolled_at:'2026-12-31T12:00:00-03:00'};
  assert.equal(executionHistoryStage(generated,0),'generated');
  assert.equal(executionHistoryStage(protocolled,0),'protocolled');
  assert.equal(executionHistoryStage(generated,100000),'partial');
  assert.equal(executionHistoryStage(protocolled,100000),'partial');
  assert.equal(executionHistoryStage(protocolled,400000),'received');
  assert.equal(executionHistoryStage(generated,450000),'received');
  assert.equal(executionHistoryStage({last_total_cents:null,protocolled_at:null},100000),'partial');
  assert.equal(executionHistoryStage({last_total_cents:0,protocolled_at:null},0),'generated');
});
