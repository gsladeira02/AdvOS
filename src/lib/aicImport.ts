// AIC is a registration/contract source, not a payment ledger.
export type AicFields = {
  name: string; doc: string; civil_status?: string; profession?: string;
  rg?: string; rg_uf?: string; address?: string; city?: string; state?: string;
  postal_code?: string; phone?: string; whatsapp?: string; email?: string;
  nationality?: string; naturalidade?: string; contract_signed_on?: string;
  contract_total_amount?: number; contract_installment_count?: number;
};
export type AicRow = { line: number; fields: AicFields };
export type AicExisting = { id: string; updated_at?: string } & Partial<Record<keyof AicFields, string | number | null>>;
export type AicIssue = { line: number; message: string };
export type AicPlan = { line: number; id?: string; expectedUpdatedAt?: string; fields: Partial<AicFields> };
const norm = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const text = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ');
const blank = (v: unknown) => v == null || String(v).trim() === '';
const bad = (v: string) => /^(?:[-–—]+|#(?:REF!|VALUE!|N\/A|NUM!|DIV\/0!|NAME\?|NULL!)|n\/a|não informado|nao informado|undefined|null)$/i.test(v);
const clean = (v: unknown) => { const s = text(v); return bad(s) ? '' : s; };
const digits = (v: unknown) => clean(v).replace(/\D/g, '');
const validUF = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

export function validAicCpf(value: unknown): string | null {
  const raw = clean(value);
  if (!/^[\d.\-\s]+$/.test(raw)) return null;
  let d = digits(raw);
  if (d.length === 10) d = '0' + d;
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return null;
  for (const n of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Number(d[i]) * (n + 1 - i);
    if ((sum * 10 % 11) % 10 !== Number(d[n])) return null;
  }
  return d;
}

export function aicDate(value: unknown, date1904 = false): string | undefined {
  const s = clean(value);
  if (!s) return;
  let y: number, m: number, d: number;
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    [y, m, d] = [value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate()];
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    const serial = Math.floor(value);
    if (serial < 1 || serial > 75000 || (!date1904 && serial === 60)) return;
    const dt = new Date((serial - (date1904 ? 24107 : serial < 60 ? 25568 : 25569)) * 86400000);
    [y, m, d] = [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()];
  } else {
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    const br = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
    if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else if (br) [y, m, d] = [Number(br[3]), Number(br[2]), Number(br[1])];
    else return;
  }
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return;
  return dt.toISOString().slice(0, 10);
}

function money(value: unknown): number | undefined {
  let s = clean(value).replace(/R\$\s*/i, '').replace(/\s/g, '');
  if (!s) return;
  if (s.includes(',')) {
    if (!/^\d+(?:\.\d{3})*,\d{1,2}$/.test(s)) return;
    s = s.replace(/\./g, '').replace(',', '.');
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n <= 9999999999.99 ? n : undefined;
}
function count(value: unknown): number | undefined {
  const s = clean(value);
  if (!/^\d+$/.test(s)) return;
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 && n <= 120 ? n : undefined;
}
function personName(name: string) {
  return name.toLocaleLowerCase('pt-BR').split(' ').map((part, i) =>
    i > 0 && /^(da|das|de|do|dos|e)$/.test(part) ? part : part.split('-').map(p => p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1)).join('-')
  ).join(' ');
}
function sameName(a: unknown, b: unknown) {
  return norm(a) === norm(b);
}
function location(raw: string, address: string): { city?: string; state?: string; conflict?: boolean } {
  const parts = raw.match(/^(.+?)\s*[/–-]\s*([a-z]{2})$/i);
  const local = parts && validUF.has(parts[2].toUpperCase()) && !/[\d<>]/.test(parts[1])
    ? { city: personName(parts[1].trim()), state: parts[2].toUpperCase() } : undefined;
  const postalFree = address.replace(/(?:,?\s*(?:cep\s*[:n.°º]*\s*)?)\d{2}\.?\d{3}-?\d{3}\s*$/i, '');
  const m = postalFree.match(/(?:^|,)\s*([^,\d<>/]+?)\s*[/–-]\s*([a-z]{2})\s*$/i);
  const residential = m && validUF.has(m[2].toUpperCase())
    ? { city: personName(m[1].trim()), state: m[2].toUpperCase() } : undefined;
  if (local && residential) {
    // Local can be the location of signature rather than the client's domicile.
    // A bairro followed by the same city is compatible, but competing cities
    // cannot be used to auto-fill the court district.
    if (local.state === residential.state && (norm(residential.city) === norm(local.city)
      || norm(residential.city).endsWith(norm(local.city)))) return local;
    return { conflict: true };
  }
  return local || residential || {};
}
const aliases = {
  name: ['NomeAutor1', 'Nome'], doc: ['CPFAutor1', 'CPF'],
  civil_status: ['Estado_Civil_Autor', 'Estado civil'], profession: ['Profissao_Autor', 'Profissão'],
  rg: ['RGAutor1', 'RG'], rg_uf: ['UF_RGAutor1', 'UF RG', 'Órgão emissor RG'],
  address: ['EnderecoAutor1', 'Endereço'], phone: ['TelefoneAutor', 'Telefone'],
  email: ['EmailAutor', 'E-mail'], local: ['Local', 'Cidade/UF'],
  city: ['Cidade'], state: ['UF', 'Estado'], postal_code: ['CEP'],
  nationality: ['Nacionalidade', 'Nacionalidade_Autor'], naturalidade: ['Naturalidade'],
  contract_signed_on: ['Data', 'Data do contrato'],
  contract_total_amount: ['ValorTotalHonorarios', 'Valor total do contrato'],
  contract_installment_count: ['NumeroParcelas', 'Quantidade de parcelas'],
} as const;

export function parseAicRows(matrix: unknown[][], date1904 = false, compiled = false) {
  const headerIndex = matrix.slice(0, 20).findIndex(row => {
    const keys = row.map(norm);
    return keys.includes('nomeautor1') && keys.includes('cpfautor1');
  });
  if (headerIndex < 0) throw new Error('Cabeçalho AIC não encontrado. Use a aba Dados Contrato.');
  const header = matrix[headerIndex].map(norm);
  const cols: Record<string, number> = {};
  for (const [key, labels] of Object.entries(aliases)) {
    cols[key] = header.findIndex(h => labels.some(a => norm(a) === h));
  }
  // The official Compilado mirror has broken financial header formulas in some
  // versions. Only use their positions when the preceding canonical layout matches.
  if (compiled && cols.name === 7 && cols.doc === 12 && cols.contract_signed_on === 17 && matrix[headerIndex].length >= 24) {
    if (cols.contract_total_amount < 0 && norm(matrix[headerIndex][18]) === 'ref') cols.contract_total_amount = 18;
    if (cols.contract_installment_count < 0 && norm(matrix[headerIndex][21]) === 'ref') cols.contract_installment_count = 21;
  }
  if (cols.contract_signed_on < 0 || cols.contract_total_amount < 0 || cols.contract_installment_count < 0)
    throw new Error('Colunas contratuais AIC não encontradas. Use a aba Dados Contrato original.');
  const rows: AicRow[] = [], issues: AicIssue[] = [];
  let total = 0, ignored = 0;
  for (let i = headerIndex + 1; i < matrix.length; i++) {
    const row = matrix[i], line = i + 1;
    const raw = (key: string) => cols[key] >= 0 ? row[cols[key]] : undefined;
    const get = (key: string) => clean(raw(key));
    if (!Object.keys(cols).some(k => get(k))) continue;
    total++;
    const name = get('name'), doc = validAicCpf(raw('doc'));
    if (!name || name.length > 180 || !doc) {
      ignored++; issues.push({ line, message: 'Nome ausente/inválido ou CPF sem dígitos verificadores válidos.' }); continue;
    }
    const fields: AicFields = { name: personName(name), doc };
    const put = (key: keyof AicFields, value: string, max: number) => {
      if (!value) return;
      if (value.length > max) { issues.push({ line, message: `Campo ${key} excede o limite e foi preservado.` }); return; }
      Object.assign(fields, { [key]: value });
    };
    put('civil_status', get('civil_status'), 120); put('profession', get('profession'), 160);
    put('rg', get('rg'), 40); put('rg_uf', get('rg_uf').toUpperCase(), 60);
    put('nationality', get('nationality'), 80); put('naturalidade', get('naturalidade'), 120);
    const address = get('address');
    put('address', address, 500);
    const explicitUF = get('state').toUpperCase();
    const place = get('city') && validUF.has(explicitUF)
      ? { city: personName(get('city')), state: explicitUF } : location(get('local'), address);
    if (place.city && place.state) { put('city', place.city, 120); put('state', place.state, 2); }
    else if ('conflict' in place && place.conflict) issues.push({ line, message: 'Local do contrato e endereço divergem; cidade/UF preservadas para revisão.' });
    else if (get('local') || address) issues.push({ line, message: 'Cidade/UF não identificada com segurança.' });
    const cepMatch = address.match(/\bcep\s*[:n.°º]*\s*(\d{2}\.?\d{3}-?\d{3})\b/i)
      || address.match(/\b(\d{2}\.?\d{3}-\d{3})\b/) || address.match(/\b(\d{8})\s*$/);
    const cep = digits(get('postal_code') || cepMatch?.[1]);
    if (cep.length === 8) fields.postal_code = cep;
    if (get('phone')) {
      const phone = digits(raw('phone')).replace(/^55(?=\d{10,11}$)/, '');
      if (/^\d{10,11}$/.test(phone)) { fields.phone = phone; fields.whatsapp = phone; }
      else issues.push({ line, message: 'Telefone inválido; campo preservado.' });
    }
    const email = get('email').toLowerCase();
    if (email) {
      if (email.length <= 180 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = email;
      else issues.push({ line, message: 'E-mail inválido; campo preservado.' });
    }
    const date = aicDate(raw('contract_signed_on'), date1904), amount = money(raw('contract_total_amount')), installments = count(raw('contract_installment_count'));
    if (date) fields.contract_signed_on = date;
    else if (get('contract_signed_on')) issues.push({ line, message: 'Data do contrato inválida; campo preservado.' });
    if (amount !== undefined) fields.contract_total_amount = amount;
    else if (get('contract_total_amount')) issues.push({ line, message: 'Valor do contrato inválido; campo preservado.' });
    if (installments !== undefined) fields.contract_installment_count = installments;
    else if (get('contract_installment_count')) issues.push({ line, message: 'Número de parcelas inválido; campo preservado.' });
    rows.push({ line, fields });
  }
  return { rows, issues, total, ignored };
}

const contractKeys = ['contract_signed_on', 'contract_total_amount', 'contract_installment_count'] as const;
const contact = (a: AicExisting, b: AicFields) => (!!b.email && String(a.email || '').toLowerCase().trim() === b.email)
  || (!!b.phone && [a.phone, a.whatsapp].some(v => digits(v).replace(/^55(?=\d{10,11}$)/, '') === b.phone));
const sameValue = (a: unknown, b: unknown) => typeof b === 'number' ? !blank(a) && Number(a) === b : String(a ?? '').trim() === b;

export function planAicImport(rows: AicRow[], existing: AicExisting[], options: { createMissing: boolean; overwrite: boolean }) {
  const groups = new Map<string, AicRow[]>();
  for (const row of rows) groups.set(row.fields.doc, [...(groups.get(row.fields.doc) || []), row]);
  const plans: AicPlan[] = [], issues: AicIssue[] = [];
  let ignored = 0, unmatched = 0, unchanged = 0;
  for (const [doc, group] of Array.from(groups.entries())) {
    const all = [...group].sort((a, b) => (b.fields.contract_signed_on || '').localeCompare(a.fields.contract_signed_on || '') || b.line - a.line);
    const first = all[0];
    if (all.some(r => !sameName(r.fields.name, first.fields.name))) {
      ignored += group.length; issues.push({ line: first.line, message: 'Mesmo CPF com nomes divergentes na planilha; registros ignorados.' }); continue;
    }
    const exact = existing.filter(c => validAicCpf(c.doc) === doc);
    const named = existing.filter(c => sameName(c.name, first.fields.name));
    const fallback = named.filter(c => blank(c.doc) && contact(c, first.fields));
    if (exact.length > 1 || (!exact.length && fallback.length > 1)) {
      ignored += group.length; issues.push({ line: first.line, message: 'Mais de um cadastro corresponde ao CPF ou contato; revisão necessária.' }); continue;
    }
    const client = exact[0] || fallback[0];
    if (client && !sameName(client.name, first.fields.name)) {
      ignored += group.length; issues.push({ line: first.line, message: 'CPF encontrado com nome divergente; cadastro preservado.' }); continue;
    }
    if (!client && named.length) {
      ignored += group.length; issues.push({ line: first.line, message: 'Cadastro com nome igual e CPF não correspondente; revisão necessária.' }); continue;
    }
    if (!client && !options.createMissing) { unmatched++; ignored += group.length; continue; }
    // Prefer the exact contract date already in the system unless replacement was requested.
    const source = (!options.overwrite && client?.contract_signed_on && all.find(r => r.fields.contract_signed_on === client.contract_signed_on)) || first;
    const sameDate = all.filter(r => r.fields.contract_signed_on === source.fields.contract_signed_on);
    const conflict = contractKeys.some(k => new Set(sameDate.map(r => r.fields[k]).filter(v => !blank(v))).size > 1);
    const incompatibleDate = !options.overwrite && !!client?.contract_signed_on && client.contract_signed_on !== source.fields.contract_signed_on;
    const fields: Partial<AicFields> = {};
    for (const [k, v] of Object.entries(source.fields)) {
      const key = k as keyof AicFields;
      if ((conflict || incompatibleDate) && contractKeys.includes(key as typeof contractKeys[number])) continue;
      if (!client || ((options.overwrite || blank(client[key])) && !sameValue(client[key], v))) Object.assign(fields, { [key]: v });
    }
    if (conflict || incompatibleDate) issues.push({ line: source.line, message: 'Dados contratuais divergentes; valores contratuais atuais preservados.' });
    ignored += group.length - 1;
    if (!Object.keys(fields).length) { unchanged++; ignored++; continue; }
    plans.push({ line: source.line, id: client?.id, expectedUpdatedAt: client?.updated_at, fields });
  }
  // A single legacy client lacking CPF must never receive two different identities.
  const targetCounts = new Map<string, number>();
  for (const plan of plans) if (plan.id) targetCounts.set(plan.id, (targetCounts.get(plan.id) || 0) + 1);
  const safePlans = plans.filter(plan => {
    if (plan.id && (targetCounts.get(plan.id) || 0) > 1) {
      ignored++; issues.push({ line: plan.line, message: 'Cadastro corresponde a mais de um CPF; nenhuma alteração gravada.' }); return false;
    }
    return true;
  });
  return { plans: safePlans, issues, ignored, unmatched, unchanged };
}
