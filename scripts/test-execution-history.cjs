const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function load(path) {
  if (process.features.typescript) {
    const {registerHooks}=require('node:module');
    const hook=registerHooks({resolve(specifier,context,nextResolve){return nextResolve(specifier==='./financeSchedule'?specifier+'.ts':specifier,context);}});
    try{return require('../'+path);}finally{hook.deregister();}
  }
  const ts = require('typescript');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Date, Map, Set, require: name => name === "./financeSchedule" ? load("src/lib/financeSchedule.ts") : require(name) });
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

const {executionDashboardMonth,executionDashboardTotals}=load('src/lib/executionShared.ts');
test('dashboard month filters end on the correct day and reject future months',()=>{
  assert.deepEqual(executionDashboardMonth('2024-02','2026-12-31'),{start:'2024-02-01',end:'2024-02-29'});
  assert.deepEqual(executionDashboardMonth('2026-12','2026-12-17'),{start:'2026-12-01',end:'2026-12-17'});
  assert.equal(executionDashboardMonth('2027-01','2026-12-31'),null);
  assert.equal(executionDashboardMonth('2025-13','2026-12-31'),null);
});
test('dashboard receipts use selected dates, outstanding reflects all payments by cutoff and excludes unknown values',()=>{
  const rows=[
    {id:'a',registered_at:'2026-10-01T12:00:00Z',last_generated_at:'2026-12-29T12:00:00Z',last_total_cents:100000},
    {id:'b',registered_at:'2026-12-01T12:00:00Z',last_generated_at:null,last_total_cents:80000},
    {id:'c',registered_at:'2026-10-01T12:00:00Z',last_generated_at:null,last_total_cents:null},
    {id:'d',registered_at:'2027-01-01T03:30:00Z',last_generated_at:null,last_total_cents:10000},
  ];
  const receipts=[
    {execution_record_id:'a',amount_cents:20000,receipt_date:'2026-10-15'},
    {execution_record_id:'a',amount_cents:30000,receipt_date:'2026-12-01'},
    {execution_record_id:'b',amount_cents:80000,receipt_date:'2026-12-30'},
  ];
  assert.deepEqual(executionDashboardTotals(rows,receipts,'2026-10-01','2026-10-31'),{received:20000,receiptsCount:1,remaining:80000,outstandingCount:1,unknownCount:1});
  assert.deepEqual(executionDashboardTotals(rows,receipts,'2026-12-01','2026-12-31'),{received:110000,receiptsCount:2,remaining:50000,outstandingCount:1,unknownCount:1});
  assert.deepEqual(executionDashboardTotals(rows,receipts,null,'2026-12-31'),{received:130000,receiptsCount:3,remaining:50000,outstandingCount:1,unknownCount:1});
});


const {parseExecutionComarca,executionComarcaKey,executionComarcaOptions,matchesExecutionComarca}=load('src/lib/executionShared.ts');
test('alternate comarcas accept a city and a Brazilian UF and normalize the input',()=>{
  assert.equal(parseExecutionComarca('  Vila Velha / es '),'Vila Velha/ES');
  assert.equal(parseExecutionComarca('São João del-Rei/MG'),'São João del-Rei/MG');
  assert.equal(parseExecutionComarca("Olho d'Água/PB"),"Olho d'Água/PB");
  for(const invalid of [null,123,'','Vitória','Vitória/XX','<x>/ES','Vitória\n/ES','3/ES','a'.repeat(121)+'/ES'])
    assert.equal(parseExecutionComarca(invalid),null,String(invalid));
});
test('comarca filters match case, accents and spacing and keep unidentified values separate',()=>{
  const options=executionComarcaOptions(['Vitória/ES','VITORIA / es','Cariacica/ES',null,' ']);
  assert.deepEqual(options,['Cariacica/ES','Vitória/ES']);
  assert.equal(matchesExecutionComarca('VITORIA/ES',executionComarcaKey('Vitória/ES')),true);
  assert.equal(matchesExecutionComarca('Cariacica/ES',executionComarcaKey('Vitória/ES')),false);
  assert.equal(matchesExecutionComarca(null,''),true);
  assert.equal(matchesExecutionComarca('Vitória/ES',''),false);
  assert.equal(matchesExecutionComarca(null,'all'),true);
});


test('dashboard comarca filter scopes receipts and outstanding balances while retaining period cutoff',()=>{
  const records=[
    {id:'a',comarca:'Vitória/ES',registered_at:'2026-10-01T12:00:00Z',last_total_cents:100000},
    {id:'b',comarca:'Cariacica/ES',registered_at:'2026-10-01T12:00:00Z',last_total_cents:80000},
    {id:'c',comarca:null,registered_at:'2026-10-01T12:00:00Z',last_total_cents:50000},
    {id:'d',comarca:'VITORIA / es',registered_at:'2026-11-01T12:00:00Z',last_total_cents:null},
  ];
  const receipts=[
    {execution_record_id:'a',amount_cents:20000,receipt_date:'2026-11-15'},
    {execution_record_id:'a',amount_cents:10000,receipt_date:'2026-12-10'},
    {execution_record_id:'b',amount_cents:30000,receipt_date:'2026-12-05'},
    {execution_record_id:'c',amount_cents:5000,receipt_date:'2026-12-10'},
    {execution_record_id:'a',amount_cents:10000,receipt_date:'2027-01-10'},
  ];
  const totals=filter=>executionDashboardTotals(records,receipts,'2026-12-01','2026-12-31',filter);
  assert.deepEqual(totals(executionComarcaKey('Vitória/ES')),{received:10000,receiptsCount:1,remaining:70000,outstandingCount:1,unknownCount:1});
  assert.deepEqual(totals(executionComarcaKey('Cariacica/ES')),{received:30000,receiptsCount:1,remaining:50000,outstandingCount:1,unknownCount:0});
  assert.deepEqual(totals(''),{received:5000,receiptsCount:1,remaining:45000,outstandingCount:1,unknownCount:0});
  assert.deepEqual(totals('all'),{received:45000,receiptsCount:3,remaining:165000,outstandingCount:3,unknownCount:1});
  assert.deepEqual(totals('serra/es'),{received:0,receiptsCount:0,remaining:0,outstandingCount:0,unknownCount:0});
});
