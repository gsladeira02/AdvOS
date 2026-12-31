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
