import { dateBR, money } from './utils';

export const DEFAULT_MESSAGE_TEMPLATES = [
  {
    name: 'Cobrança vencida',
    slug: 'cobranca_vencida',
    shortcut: '/cobranca',
    category: 'cobranca',
    active: true,
    body: `Olá, {{primeiro_nome}}. Tudo bem?\n\nIdentificamos uma parcela em aberto referente ao seu atendimento com o escritório.\n\nParcela: {{parcela}}\nValor: {{valor}}\nVencimento: {{vencimento}}\n\n{{linha_link_asaas}}\n\nQualquer dúvida, estamos à disposição.`,
  },
  {
    name: 'Cobrança vencendo hoje',
    slug: 'cobranca_vencendo_hoje',
    shortcut: '/vencendo',
    category: 'cobranca',
    active: true,
    body: `Olá, {{primeiro_nome}}. Tudo bem?\n\nPassando para lembrar que a parcela referente ao seu atendimento vence hoje.\n\nParcela: {{parcela}}\nValor: {{valor}}\n\n{{linha_link_asaas}}\n\nQualquer dúvida, estamos à disposição.`,
  },
  {
    name: 'Contrato e cobrança',
    slug: 'contrato_e_cobranca',
    shortcut: '/contrato',
    category: 'contrato',
    active: true,
    body: `Olá, {{primeiro_nome}}. Tudo bem?\n\nSeguem os links referentes ao seu atendimento com o escritório:\n\nAssinatura do documento:\n{{link_assinatura}}\n\nPagamento:\n{{link_asaas}}\n\nApós a assinatura e confirmação do pagamento, daremos andamento ao serviço.`,
  },
  {
    name: 'Lembrete de assinatura',
    slug: 'lembrete_assinatura',
    shortcut: '/assinatura',
    category: 'assinatura',
    active: true,
    body: `Olá, {{primeiro_nome}}. Tudo bem?\n\nEstamos passando para lembrar que o documento enviado para assinatura ainda está pendente.\n\nVocê pode assinar pelo link abaixo:\n{{link_assinatura}}\n\nQualquer dúvida, estamos à disposição.`,
  },
  {
    name: 'Pedido de documentos',
    slug: 'pedido_documentos',
    shortcut: '/documentos',
    category: 'documentos',
    active: true,
    body: `Olá, {{primeiro_nome}}. Tudo bem?\n\nPara darmos andamento ao seu atendimento, precisamos que envie os documentos solicitados.\n\nPode encaminhar por aqui mesmo no WhatsApp. Assim que recebermos, conferimos e damos sequência.`,
  },
];

export function normalizeClientName(name?: string|null) {
  const particles=new Set(['de','da','do','das','dos','e']);
  const suffixes=new Set(['LTDA','LTDA.','ME','ME.','EPP','EPP.','EIRELI','SLU','S/A','S.A.','SA','S/S','SPE','SCP','MEI']);
  const words=String(name||'').trim().split(/\s+/);
  return words.map((word,index)=>{
    const lower=word.toLocaleLowerCase('pt-BR');
    if(index>0&&particles.has(lower))return lower;
    if(index===words.length-1&&index>0&&suffixes.has(word))return word;
    return lower.replace(new RegExp('\\p{L}+','gu'),part=>part.charAt(0).toLocaleUpperCase('pt-BR')+part.slice(1));
  }).join(' ');
}
export function firstName(name?: string | null) {
  return normalizeClientName(name).split(/\s+/)[0] || '';
}

type TemplateIdentity = {
  slug?: string | null;
  name?: string | null;
  meta_template_name?: string | null;
};

const canonicalOrder = [
  'primeiro_nome', 'cliente', 'parcela', 'valor', 'vencimento',
  'servico', 'link_asaas', 'link_assinatura', 'escritorio',
  'telefone_escritorio', 'usuario', 'usuario_nome_completo',
];

// A ordem é a do corpo aprovado na Meta, não a ordem genérica dos campos.
export const chargeTemplateOrders: Record<string, string[]> = {
  cobranca_vencida: ['primeiro_nome', 'usuario', 'vencimento', 'valor', 'parcela'],
  lembrete_pagamento: ['primeiro_nome', 'parcela', 'valor', 'vencimento'],
  cobranca_vencendo_hoje: ['primeiro_nome', 'parcela', 'valor', 'vencimento'],
  pagamento_confirmado: ['primeiro_nome','valor','parcela','data_pagamento'],
  pagamento_confirmado_pt_br: ['primeiro_nome','valor','parcela','data_pagamento'],
  lembrete_agendamento: ['primeiro_nome','data_agendamento','horario_agendamento','modalidade'],
  lembrete_agendamento_pt_br: ['primeiro_nome','data_agendamento','horario_agendamento','modalidade'],
  assinatura_documento_pendente: ['primeiro_nome','documento','prazo_assinatura'],
  assinatura_documento_pendente_pt_br: ['primeiro_nome','documento','prazo_assinatura'],
};

// The revised approved overdue template contains four parameters, while the prior version had five.
export function knownTemplateOrder(name:string,count:number):string[]|undefined {
  if(name==='cobranca_vencida'&&count===4)return ['primeiro_nome','usuario','vencimento','valor'];
  const order=chargeTemplateOrders[name];return order?.length===count?order:undefined;
}

function normalizeTemplateIdentity(value?: string | null) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function positionalOrder(identity: TemplateIdentity, namedKeys: string[], count:number) {
  const templateKey = [identity.meta_template_name, identity.slug, identity.name]
    .map(normalizeTemplateIdentity)
    .find((key) => Object.prototype.hasOwnProperty.call(chargeTemplateOrders, key));
  return templateKey ? (knownTemplateOrder(templateKey,count)||chargeTemplateOrders[templateKey]) : namedKeys.length ? namedKeys : canonicalOrder;
}

function formatInstallment(value: string, alreadyLabeled: boolean) {
  // Remova apenas o rótulo inicial, nunca os dados da parcela (ex.: 03/10).
  const prefix = /^(?:parcela|parc\.?)(?=\s|[:–—-]|$)\s*[:–—-]?\s*/i;
  let detail = value.trim();
  let hadLabel = false;
  while (detail && prefix.test(detail)) {
    hadLabel = true;
    detail = detail.replace(prefix, '').trim();
  }
  if (alreadyLabeled) return detail || '—';
  if (hadLabel || /^\d+(?:\s*\/\s*\d+)?$/.test(detail)) {
    return detail ? `Parcela ${detail}` : 'Parcela';
  }
  return detail;
}

export function prepareMessageTemplate(template: string, values: Record<string, any>, identity: TemplateIdentity = {}) {
  const clientName = normalizeClientName(String(values.cliente || ''));
  const userName = String(values.usuario || values.userName || values.nome_usuario || '').trim();
  const linkAsaas = String(values.link_asaas || '').trim();
  const linkAssinatura = String(values.link_assinatura || '').trim();

  const dateValue=(value:any)=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))?dateBR(String(value)):String(value||'').trim();
  const vars: Record<string, string> = {
    cliente: clientName,
    primeiro_nome: normalizeClientName(String(values.primeiro_nome || firstName(clientName) || clientName || '')),
    usuario: firstName(userName) || userName || 'equipe',
    usuario_nome_completo: userName || 'equipe',
    servico: String(values.servico || '').trim(),
    parcela: String(values.parcela || '').trim(),
    valor: typeof values.valor === 'number' ? money(values.valor) : String(values.valor || '').trim(),
    vencimento: /^\d{4}-\d{2}-\d{2}$/.test(String(values.vencimento_iso || values.vencimento || ''))
      ? dateBR(String(values.vencimento_iso || values.vencimento)) : String(values.vencimento || '').trim(),
    data_pagamento: dateValue(values.data_pagamento),
    data_agendamento: dateValue(values.data_agendamento),
    horario_agendamento: String(values.horario_agendamento||'').trim(),
    modalidade: String(values.modalidade||'').trim(),
    documento: String(values.documento||'').trim(),
    prazo_assinatura: dateValue(values.prazo_assinatura),
    link_asaas: linkAsaas,
    link_assinatura: linkAssinatura,
    escritorio: String(values.escritorio || 'escritório').trim(),
    telefone_escritorio: String(values.telefone_escritorio || '').trim(),
    linha_link_asaas: linkAsaas ? `Você pode regularizar pelo link abaixo:\n${linkAsaas}` : 'Para regularizar, entre em contato conosco por este WhatsApp.',
  };

  const placeholder = /{{\s*([a-zA-Z0-9_]+)\s*}}/g;
  const matches = Array.from(template.matchAll(placeholder));
  const namedKeys = Array.from(new Set(matches.map((match) => match[1]).filter((key) => !/^\d+$/.test(key))));
  const order = positionalOrder(identity, namedKeys, Math.max(0, ...matches.map(m=>/^\d+$/.test(m[1])?Number(m[1]):0)));
  const keyFor = (token: string) => /^\d+$/.test(token) ? order[Number(token) - 1] : token;

  // Ex.: "parcela {{2}}" e "Parcela: {{parcela}}" já têm o rótulo fixo.
  // O valor da variável precisa ser idêntico na prévia e no corpo enviado à Meta.
  const alreadyLabeled = matches.some((match) => {
    if (keyFor(match[1]) !== 'parcela') return false;
    const before = template.slice(0, match.index);
    const currentSentence = before.split(/[.!?;\n]/).pop() || '';
    // No modelo de vencidas, o texto já diz "pagamento da parcela" na mesma frase.
    return /\bparcelas?\b/i.test(currentSentence)
      || /\bparcelas?\s*(?:n[º°o.]?\s*)?[:–—-]?\s*[*_~]*\s*$/i.test(before);
  });
  vars.parcela = formatInstallment(vars.parcela, alreadyLabeled);

  const valueFor = (key: string | undefined) => key && Object.prototype.hasOwnProperty.call(vars, key) ? (vars[key] || '—') : '—';
  const maxPosition = Math.max(0, ...matches.filter((match) => /^\d+$/.test(match[1])).map((match) => Number(match[1])));
  const parameters = maxPosition
    ? Array.from({ length: maxPosition }, (_, index) => valueFor(order[index]))
    : namedKeys.map(valueFor);

  const missing = Array.from(new Set(matches.map(match=>keyFor(match[1])).filter(key=>!key||!vars[key]||vars[key]==='—')));
  if(!clientName&&!values.primeiro_nome&&matches.some(match=>keyFor(match[1])==='primeiro_nome'))missing.push('primeiro_nome');
  const message = template.replace(placeholder, (match, token: string) => {
    const key = keyFor(token);
    // Mantenha o comportamento de modelos locais com campos opcionais vazios.
    if (!/^\d+$/.test(token)) return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match;
    return valueFor(key);
  })
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();

  return { message, parameters, missing };
}

export function renderMessageTemplate(template: string, values: Record<string, any>, identity: TemplateIdentity = {}) {
  return prepareMessageTemplate(template, values, identity).message;
}
