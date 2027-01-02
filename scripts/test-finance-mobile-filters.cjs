const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const source = fs.readFileSync('src/components/FinanceiroSpreadsheet.tsx', 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} });
const createNode = (type, props = {}) => ({ type, props });
const children = node => Array.isArray(node) ? node : node?.props?.children ?? [];
const nodes = node => Array.isArray(node)
  ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(children(node))] : [];
const text = node => Array.isArray(node) ? node.map(text).join('') : typeof node === 'object' && node ? text(children(node)) : String(node ?? '');
const find = (tree, predicate) => {
  const node = nodes(tree).find(predicate);
  assert.ok(node, 'UI control should exist');
  return node;
};

const actualCalendar = {};
require("node:vm").runInNewContext(ts.transpileModule(fs.readFileSync("src/lib/financeSchedule.ts","utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:actualCalendar,Date,Intl});

function mount(today="2026-12-30",holiday=false) {
  let position = 0;
  const state = [];
  const react = {
    useState(initial) {
      const index = position++;
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], next => { state[index] = typeof next === 'function' ? next(state[index]) : next; }];
    },
    useEffect() {}, useMemo(fn) { return fn(); },
    useRef() { return { current: null }; }, useId() { return 'filter-title'; },
  };
  const clients = [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Beto' }, { id: 'c', name: 'Caio' }];
  const installments = [
    ['1','2026-01-01',120,'a','atrasado'],
    ['2','2026-02-01',50,'b','atrasado'],
    ['3','2026-03-01',320,'c','atrasado'],
    ['4','2026-12-30',90,'a','pendente'],
  ].concat(holiday?[['5','2026-12-31',100,'b','pendente'],['6','2027-01-01',110,'c','pendente'],['7','2027-01-04',200,'a','pendente']]:[]).map(([id,due_date,amount,clientId,status]) => ({ id,due_date,amount,status,financial_contracts:{clients:clients.find(c=>c.id===clientId)} }));
  const jsx = { jsx: createNode, jsxs: createNode, Fragment: 'fragment' };
  const imports = {
    react, 'react/jsx-runtime': jsx, 'react-dom': { createPortal: (node, target) => createNode('portal', {children:node,target}) },
    '@/components/AppleDateField': { AppleDateField: 'date-field' },
    '@/lib/financeSchedule': {
      todayBrazil: () => today, allowedFinancialStatus: () => true,
      financialStatus: s => s, matchesFinancialToday: actualCalendar.matchesFinancialToday, chargeBreakdown: item => ({total:item.amount,principal:item.amount}),
    },
    'next/link': 'link', 'lucide-react': {},
    '@/components/FinanceWhatsappCharge': {FinanceWhatsappCharge:'charge'},
    '@/lib/utils': {dateBR: s => s, money: n => String(n)},
    '@/components/TablePagination': {TablePagination:'pagination'},
    '@/components/FinanceInstallmentActions': {FinanceInstallmentActions:'actions'},
    '@/lib/finance': {paymentMethodLabel: () => 'Pix'},
    '@/lib/financeBatchCharge': {chargeUrl: () => '', installmentLabel: () => 'Cobrança de honorários'},
    '@/components/FinanceBatchActions': {FinanceBatchActions:'batch-actions'},
  };
  const module = {exports:{}};
  new Function('require','module','exports','document',outputText)(
    id => { assert.ok(id in imports, id); return imports[id]; }, module, module.exports, {body:'body'}
  );
  const render = () => { position=0; return module.exports.FinanceiroSpreadsheet({installments,clients,templates:[]}); };
  const dialog = () => find(render(), n => n.props.role==='dialog');
  const click = (label, tree=dialog()) => find(tree,n=>n.type==='button' && text(n).includes(label)).props.onClick();
  const open = () => click('Filtros',render());
  const select = (label,value) => {
    const field = find(dialog(),n=>n.type==='label' && text(n).includes(label));
    find(field,n=>n.type==='select').props.onChange({target:{value}});
  };
  const changeDate = (label,value) => find(dialog(),n=>n.type==='date-field' && n.props['aria-label']===label).props.onValueChange(value);
  const names = () => nodes(find(render(),n=>n.props.className==='mobile-record-list md:hidden'))
    .filter(n=>n.type==='details').map(n=>text(find(n,x=>x.props.className==='mobile-record-main')).split('Vence')[0]);
  return {render,dialog,click,open,select,changeDate,names};
}

test('mobile filters only apply on confirmation, close the portal and reset the page', () => {
  const app=mount();
  assert.deepEqual(app.names(),['Ana','Beto','Caio']);
  app.open();
  assert.ok(nodes(app.render()).some(n=>n.type==='portal' && n.props.target==='body'));
  app.select('Cliente','b');
  assert.deepEqual(app.names(),['Ana','Beto','Caio']);
  app.click('Aplicar filtros');
  assert.deepEqual(app.names(),['Beto']);
  assert.ok(!nodes(app.render()).some(n=>n.props.role==='dialog'));
  assert.equal(find(app.render(),n=>n.type==='pagination').props.page,1);
});

test('mobile sorting works both ways by due date and value; clearing and closing are safe', () => {
  const app=mount();
  app.open(); app.click('Limpar filtros'); app.click('Decrescente'); app.click('Aplicar filtros');
  assert.deepEqual(app.names(),['Ana','Caio','Beto','Ana']);
  app.open(); app.select('Ordenar por','amount'); app.click('Crescente'); app.click('Aplicar filtros');
  assert.deepEqual(app.names(),['Beto','Ana','Ana','Caio']);
  app.open(); app.click('Decrescente'); app.click('Aplicar filtros');
  assert.deepEqual(app.names(),['Caio','Ana','Ana','Beto']);
  app.open(); app.click('Crescente'); find(app.dialog(),n=>n.props['aria-label']==='Fechar filtros').props.onClick();
  assert.deepEqual(app.names(),['Caio','Ana','Ana','Beto']);
});

test('date ranges reject inverted values and apply selected dates and today', () => {
  const app=mount();
  app.open(); app.click('Limpar filtros');
  app.changeDate('Data inicial','2026-02-01'); app.changeDate('Data final','2026-01-01');
  assert.equal(find(app.dialog(),n=>n.type==='button' && text(n)==='Aplicar filtros').props.disabled,true);
  app.changeDate('Data final','2026-02-28'); app.click('Aplicar filtros');
  assert.deepEqual(app.names(),['Beto']);
  app.open(); app.click('Hoje'); app.click('Aplicar filtros');
  assert.deepEqual(app.names(),['Ana']);
});

test('the mobile modal has a centered fixed overlay and a non-scrolling action footer', () => {
  const css=fs.readFileSync('src/app/globals.css','utf8');
  assert.match(css,/\.finance-filter-overlay\{[^}]*position:fixed;[^}]*align-items:center;justify-content:center/);
  assert.match(css,/\.finance-filter-content\{[^}]*overflow-y:auto/);
  assert.match(css,/\.finance-filter-footer\{flex:none/);
});

test('Hoje shows the outstanding year-end carryover on weekend and first business day in the mobile modal',()=>{
 for(const [date,expected] of [['2027-01-02',['Beto','Caio']],['2027-01-04',['Beto','Caio','Ana']]]){
  const app=mount(date,true);app.open();app.click('Hoje');app.click('Aplicar filtros');assert.deepEqual(app.names(),expected);
 }
});
