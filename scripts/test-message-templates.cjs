const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const root = path.resolve(__dirname, '..');
const out = mkdtempSync(path.join(tmpdir(), 'advos-message-templates-'));
after(() => rmSync(out, { recursive: true, force: true }));
execFileSync(process.execPath, [
  require.resolve('typescript/bin/tsc'), 'src/lib/messageTemplates.ts',
  '--target', 'ES2017', '--lib', 'ESNext,DOM', '--module', 'commonjs',
  '--skipLibCheck', '--outDir', out,
], { cwd: root, stdio: 'inherit' });
const { prepareMessageTemplate, renderMessageTemplate, DEFAULT_MESSAGE_TEMPLATES } = require(path.join(out, 'messageTemplates.js'));

const values = {
  cliente: 'Cliente Exemplo',
  usuario: 'Gabriel Exemplo',
  parcela: 'Parcela 3/10',
  valor: 'R$ 250,00',
  vencimento_iso: '2026-12-10',
};
const overdue = 'Olá, {{1}}, tudo bem?\nMeu nome é {{2}}.\nIdentificamos que o pagamento da parcela com vencimento em {{3}}, no valor de {{4}}, referente a {{5}}, encontra-se em aberto.';
const overdueIdentity = { meta_template_name: 'cobranca_vencida' };

test('cobrança vencida usa a ordem do modelo aprovado na Meta', () => {
  const { message, parameters } = prepareMessageTemplate(overdue, values, overdueIdentity);
  assert.deepEqual(parameters, ['Cliente', 'Gabriel', '10/12/2026', 'R$ 250,00', '3/10']);
  assert.match(message, /Meu nome é Gabriel/);
  assert.match(message, /vencimento em 10\/12\/2026, no valor de R\$ 250,00, referente a 3\/10/);
  assert.equal(message, overdue.replace(/{{(\d+)}}/g, (_, index) => parameters[Number(index) - 1]));
  assert.equal(renderMessageTemplate(overdue, values, overdueIdentity), message);
  assert.equal((message.match(/\bparcela\b/gi) || []).length, 1);
});

test('lembrete de hoje não repete parcela e mantém quatro parâmetros', () => {
  const body = 'Olá, {{1}}! A parcela {{2}} do seu contrato, no valor de {{3}}, vence hoje ({{4}}).';
  const { message, parameters } = prepareMessageTemplate(body, values, { meta_template_name: 'lembrete_pagamento' });
  assert.deepEqual(parameters, ['Cliente', '3/10', 'R$ 250,00', '10/12/2026']);
  assert.equal(message, 'Olá, Cliente! A parcela 3/10 do seu contrato, no valor de R$ 250,00, vence hoje (10/12/2026).');
});

test('rótulo é removido quando já existe no modelo, sem perder número', () => {
  for (const parcela of ['3/10', 'Parcela 3/10', 'parcela: parcela 3/10', 'PARCELA - 3/10']) {
    const { message, parameters } = prepareMessageTemplate('Parcela: {{parcela}}', { ...values, parcela });
    assert.equal(message, 'Parcela: 3/10');
    assert.deepEqual(parameters, ['3/10']);
  }
});

test('rótulo aparece apenas uma vez quando o modelo não o inclui antes da variável', () => {
  for (const parcela of ['3/10', 'Parcela 3/10', 'Parcela parcela 3/10']) {
    const { message, parameters } = prepareMessageTemplate('Referente a {{parcela}}', { ...values, parcela });
    assert.equal(message, 'Referente a Parcela 3/10');
    assert.deepEqual(parameters, ['Parcela 3/10']);
  }
});

test('modelo local nomeado continua funcional e data ISO vira data brasileira', () => {
  const message = renderMessageTemplate(DEFAULT_MESSAGE_TEMPLATES[0].body, { ...values, vencimento_iso: '', vencimento: '2026-12-10' });
  assert.match(message, /Parcela: 3\/10\nValor: R\$ 250,00\nVencimento: 10\/12\/2026/);
  assert.doesNotMatch(message, /{{/);
});

test('modelo posicional genérico mantém ordem anterior e não desloca campos vazios', () => {
  const result = prepareMessageTemplate('{{1}} - {{2}} - {{3}} - {{4}} - {{5}}', { ...values, cliente: '', primeiro_nome: 'Teste' });
  assert.deepEqual(result.parameters, ['Teste', '—', 'Parcela 3/10', 'R$ 250,00', '10/12/2026']);
});

test('descrição sem rótulo nem número permanece intacta', () => {
  assert.equal(prepareMessageTemplate('Referente a {{parcela}}', { parcela: 'Entrada contratual' }).message, 'Referente a Entrada contratual');
});

test('pagamento confirmado usa valor, parcela e data efetiva do pagamento',()=>{
 const result=prepareMessageTemplate('Olá, {{1}}. Recebemos {{2}}, referente a {{3}}. Pagamento em {{4}}.',{...values,data_pagamento:'2026-12-18'}, {meta_template_name:'pagamento_confirmado'});
 assert.deepEqual(result.parameters,['Cliente','R$ 250,00','Parcela 3/10','18/12/2026']);assert.deepEqual(result.missing,[]);
});
test('lembrete de agendamento e assinatura usam dados próprios, não de cobrança',()=>{
 const appointment=prepareMessageTemplate('{{1}} Data: {{2}} Horário: {{3}} Modalidade: {{4}}',{...values,data_agendamento:'2026-12-20',horario_agendamento:'10:30',modalidade:'Online'},{meta_template_name:'lembrete_agendamento'});
 assert.deepEqual(appointment.parameters,['Cliente','20/12/2026','10:30','Online']);
 const signature=prepareMessageTemplate('{{1}} Documento {{2}} Prazo {{3}}',{...values,documento:'Contrato',prazo_assinatura:'2026-12-22'},{meta_template_name:'assinatura_documento_pendente'});
 assert.deepEqual(signature.parameters,['Cliente','Contrato','22/12/2026']);
});
test('modelo sinaliza data de pagamento ausente em vez de usar vencimento',()=>{
 const result=prepareMessageTemplate('{{1}} {{2}} {{3}} {{4}}',values,{meta_template_name:'pagamento_confirmado'});
 assert(result.missing.includes('data_pagamento'));assert.equal(result.parameters[3],'—');
});

test('names are formatted in preview and actual template parameters even with stale uppercase records',()=>{
 const result=prepareMessageTemplate('Olá {{primeiro_nome}}, cliente {{cliente}}. Valor: {{valor}}.',{...values,cliente:'JOÃO DA SILVA',primeiro_nome:'JOÃO'});
 assert.deepEqual(result.parameters,['João','João da Silva','R$ 250,00']);
 assert.equal(result.message,'Olá João, cliente João da Silva. Valor: R$ 250,00.');
 const names=prepareMessageTemplate('Olá {{primeiro_nome}}. {{cliente}}',{cliente:"ÉRICA D'ÁVILA"});assert.deepEqual(names.parameters,['Érica',"Érica D'Ávila"]);
});
