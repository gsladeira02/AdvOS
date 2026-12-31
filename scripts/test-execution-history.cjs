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
