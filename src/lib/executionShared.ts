import { isFinancialOverdue, businessDaysLate } from "./financeSchedule";

export type ExecutionClient = {
  id: string;
  name: string;
  nationality: string | null;
  naturalidade: string | null;
  civil_status: string | null;
  profession: string | null;
  rg: string | null;
  rg_uf: string | null;
  doc: string | null;
  address: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  contract_signed_on: string | null;
  contract_total_amount: number | string | null;
  contract_installment_count: number | null;
};
export type ExecutionInstallment = {
  id: string;
  contract_id: string;
  client_id: string;
  amount: number | string;
  due_date: string | null;
  status: string | null;
  paid_at: string | null;
  description?: string | null;
};
export type ExecutionRecord = {
  id: string;
  client_id: string | null;
  client_name: string;
  comarca: string | null;
  registered_at: string;
  last_generated_at: string | null;
  generation_count: number;
  last_total_cents: number | string | null;
  last_installment_count: number | null;
  protocolled_at: string | null;
};
export function pendingExecutionClients<T extends {id:string}>(clients:T[], records:Pick<ExecutionRecord,'client_id'>[]) {
  const generated = new Set(records.map(record=>record.client_id).filter(Boolean));
  return clients.filter(client=>!generated.has(client.id));
}
export type ExecutionReceipt = {
  id:string;
  execution_record_id:string;
  amount_cents:number|string;
  receipt_date:string;
  created_at:string;
};
export const EXECUTION_RECEIPT_MAX_CENTS=100000000000;
export function parseExecutionReceiptAmount(value:string):number|null {
  let raw=value.trim().replace(/^R\$\s*/i,'');
  if(raw.includes(',')){
    if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(raw))return null;
    raw=raw.replace(/\./g,'').replace(',','.');
  }else if(/^\d{1,3}(?:\.\d{3})+$/.test(raw)){
    raw=raw.replace(/\./g,'');
  }
  if(!/^\d+(?:\.\d{1,2})?$/.test(raw))return null;
  const [whole,fraction='']=raw.split('.');
  const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  return Number.isSafeInteger(cents)&&cents>=1&&cents<=EXECUTION_RECEIPT_MAX_CENTS?cents:null;
}
export function isExecutionReceiptDate(value:string,today:string) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1900-01-01'||value>today)return false;
  const date=new Date(value+'T00:00:00Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
export function executionReceiptBalance(totalCents:number|string|null,receivedCents:number) {
  const total=totalCents==null?null:Number(totalCents);
  const validTotal=total!=null&&Number.isSafeInteger(total)&&total>=0?total:null;
  return {total:validTotal,received:receivedCents,
    remaining:validTotal==null?null:Math.max(0,validTotal-receivedCents),
    excess:validTotal==null?0:Math.max(0,receivedCents-validTotal)};
}
// Mutually exclusive workflow statuses: receipts take precedence without
// implicitly changing the independent, manually confirmed protocol checkbox.
export type ExecutionHistoryStage = 'generated' | 'protocolled' | 'partial' | 'received';
export function executionHistoryStage(row:Pick<ExecutionRecord,'last_total_cents'|'protocolled_at'>,receivedCents:number):ExecutionHistoryStage {
  if(receivedCents>0){
    const balance=executionReceiptBalance(row.last_total_cents,receivedCents);
    return balance.remaining===0?'received':'partial';
  }
  return row.protocolled_at?'protocolled':'generated';
}
export function executionDashboardMonth(month:string,today:string):{start:string;end:string}|null {
  if(!/^\d{4}-\d{2}$/.test(month)||month<'1900-01'||month>today.slice(0,7))return null;
  const [year,m]=month.split('-').map(Number);
  if(m<1||m>12)return null;
  const days=new Date(Date.UTC(year,m,0)).getUTCDate();
  const end=month+'-'+String(days).padStart(2,'0');
  return {start:month+'-01',end:end>today?today:end};
}
export function executionDashboardTotals(records:ExecutionRecord[],receipts:ExecutionReceipt[],start:string|null,end:string,comarcaFilter='all'){
  const matchingRecords=records.filter(record=>matchesExecutionComarca(record.comarca,comarcaFilter));
  const matchingIds=new Set(matchingRecords.map(record=>record.id));
  const receivedByRecord=new Map<string,number>();
  let received=0,receiptsCount=0,remaining=0,outstandingCount=0,unknownCount=0;
  for(const receipt of receipts){
    if(!matchingIds.has(receipt.execution_record_id))continue;
    const amount=Number(receipt.amount_cents);
    if(!Number.isSafeInteger(amount)||amount<1||receipt.receipt_date>end)continue;
    receivedByRecord.set(receipt.execution_record_id,(receivedByRecord.get(receipt.execution_record_id)||0)+amount);
    if(start==null||receipt.receipt_date>=start){received+=amount;receiptsCount++;}
  }
  for(const record of matchingRecords){
    const stamp=[record.registered_at,record.last_generated_at].filter((stamp):stamp is string=>Boolean(stamp)).sort((a,b)=>new Date(a).getTime()-new Date(b).getTime())[0];
    const date=stamp?todayInBrazilDate(stamp):null;
    if(!date||date>end)continue;
    const balance=executionReceiptBalance(record.last_total_cents,receivedByRecord.get(record.id)||0);
    if(balance.remaining==null){unknownCount++;continue;}
    remaining+=balance.remaining;
    if(balance.remaining>0)outstandingCount++;
  }
  return {received,receiptsCount,remaining,outstandingCount,unknownCount};
}
function todayInBrazilDate(stamp:string) {
  const d=new Date(stamp);
  if(!Number.isFinite(d.getTime()))return null;
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
}
export type ExecutionHistorySortKey = 'client' | 'comarca' | 'generated' | 'total' | 'received' | 'remaining' | 'protocol';
export type ExecutionHistorySortDir = 'asc' | 'desc';
export function sortExecutionHistory(records: ExecutionRecord[], key: ExecutionHistorySortKey, direction: ExecutionHistorySortDir, nameFor: (row: ExecutionRecord) => string = row=>row.client_name, receivedFor: (row:ExecutionRecord)=>number = ()=>0) {
  const collator = new Intl.Collator('pt-BR',{sensitivity:'base',numeric:true});
  const compareName=(a:ExecutionRecord,b:ExecutionRecord)=>collator.compare(nameFor(a),nameFor(b)) || a.id.localeCompare(b.id);
  function value(row:ExecutionRecord): string | number | null {
    if(key==='client')return nameFor(row);
    if(key==='comarca')return row.comarca || null;
    if(key==='generated')return row.last_generated_at ? Date.parse(row.last_generated_at) : null;
    if(key==='protocol')return row.protocolled_at ? Date.parse(row.protocolled_at) : 0;
    if(key==='received')return receivedFor(row);
    if(key==='remaining')return executionReceiptBalance(row.last_total_cents,receivedFor(row)).remaining;
    return row.last_total_cents == null ? null : Number(row.last_total_cents);
  }
  return [...records].sort((a,b)=>{
    const x=value(a),y=value(b);
    const xm=x==null||(typeof x==='number'&&!Number.isFinite(x));
    const ym=y==null||(typeof y==='number'&&!Number.isFinite(y));
    // Unknown dates, values and comarcas always stay at the bottom.
    if(xm!==ym)return xm?1:-1;
    if(xm&&ym)return compareName(a,b);
    const compared=typeof x==='number'&&typeof y==='number'?x-y:collator.compare(String(x),String(y));
    return compared ? (direction==='asc'?compared:-compared) : compareName(a,b);
  });
}
export type ExecutionLine = {
  id: string;
  due_date: string;
  principalCents: number;
  daysLate: number;
  alreadyDue: boolean;
  interestCents: number;
  surchargeCents: number;
  totalCents: number;
  description: string;
};
export type ExecutionCalculation = {
  lines: ExecutionLine[];
  principalCents: number;
  interestCents: number;
  surchargeCents: number;
  amountDueCents: number;
  additionalFineCents: number;
  totalCents: number;
};
export function todayInBrazil(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}
function isoToUTC(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Data inválida.');
  return Date.parse(value + 'T00:00:00.000Z');
}
export const EXECUTION_REQUIRED: { key: keyof ExecutionClient; label: string }[] = [
  { key: 'name', label: 'Nome' },
  { key: 'nationality', label: 'Nacionalidade' },
  { key: 'civil_status', label: 'Estado civil' },
  { key: 'profession', label: 'Profissão' },
  { key: 'rg', label: 'RG' },
  { key: 'rg_uf', label: 'Órgão/UF do RG' },
  { key: 'doc', label: 'CPF' },
  { key: 'address', label: 'Endereço' },
  { key: 'contract_signed_on', label: 'Data do contrato' },
  { key: 'contract_total_amount', label: 'Valor total do contrato' },
  { key: 'contract_installment_count', label: 'Quantidade de parcelas do contrato' },
];
export function missingExecutionFields(client: ExecutionClient) {
  const missing = EXECUTION_REQUIRED.filter(({key}) => client[key] == null || String(client[key]).trim() === '').map(x => x.label);
  if (!extractClientComarca(client.address, client.city, client.state)) missing.push('Cidade/UF identificável no endereço');
  if (client.doc && client.doc.replace(/\D/g, '').length !== 11) missing.push('CPF válido de 11 dígitos');
  if (client.contract_total_amount != null && !(Number(client.contract_total_amount) > 0)) missing.push('Valor do contrato acima de zero');
  if (client.contract_installment_count != null && !(Number(client.contract_installment_count) >= 1)) missing.push('Quantidade de parcelas maior que zero');
  if (client.contract_signed_on && !/^\d{4}-\d{2}-\d{2}$/.test(client.contract_signed_on)) missing.push('Data de contrato válida');
  return missing;
}
export function isOutstandingCollectible(item: ExecutionInstallment, today: string) {
  const status = String(item.status || '').trim().toLowerCase();
  if (['pago','recebido','confirmado','received','confirmed','paid','cancelado','cancelada','canceled','cancelled','refunded','estornado'].includes(status)) return false;
  if (item.paid_at || !item.due_date || !(Number(item.amount) > 0)) return false;
  try { return Number.isFinite(isoToUTC(item.due_date)) && Number.isFinite(isoToUTC(today)); } catch { return false; }
}
export function isOverdueCollectible(item: ExecutionInstallment, today: string) {
  return isOutstandingCollectible(item,today) && !!item.due_date && isFinancialOverdue(item.due_date,today);
}
export function calculateExecution(items: ExecutionInstallment[], today: string, additionalFineCents = 0): ExecutionCalculation {
  if (!Number.isSafeInteger(additionalFineCents) || additionalFineCents < 0 || additionalFineCents > 1000000000) throw new Error('Multa inválida.');
  const lines = items.map(item => {
    if (!isOutstandingCollectible(item, today) || !item.due_date) throw new Error('Parcela paga, cancelada, sem vencimento ou inválida.');
    const principalCents = Math.round(Number(item.amount) * 100);
    if (!Number.isSafeInteger(principalCents) || principalCents < 1 || principalCents > 1000000000) throw new Error('Valor inválido de parcela.');
    const daysLate = businessDaysLate(item.due_date,today);
    // Juros simples de 5% ao mês, pro rata por dias úteis de atraso / 30.
    const interestCents = Math.round(principalCents * 0.05 * (daysLate / 30));
    // Encargo fixo de 10% por parcela selecionada, uma única vez.
    const surchargeCents = Math.round(principalCents * 0.10);
    return {
      id: item.id, due_date: item.due_date, principalCents, daysLate, alreadyDue: daysLate > 0, interestCents,
      surchargeCents, totalCents: principalCents + interestCents + surchargeCents,
      description: item.description || 'Parcela contratual',
    };
  });
  if (!lines.length) throw new Error('Não existem parcelas em aberto.');
  const principalCents = lines.reduce((sum, x) => sum + x.principalCents, 0);
  const interestCents = lines.reduce((sum, x) => sum + x.interestCents, 0);
  const surchargeCents = lines.reduce((sum, x) => sum + x.surchargeCents, 0);
  const amountDueCents = principalCents + interestCents + surchargeCents;
  return { lines, principalCents, interestCents, surchargeCents, amountDueCents, additionalFineCents, totalCents: amountDueCents + additionalFineCents };
}
export function formatReal(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', {style:'currency', currency:'BRL'});
}
export function formatBRDate(isoDate: string) {
  const [y,m,d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export function extractClientComarca(address: string | null, city?: string | null, state?: string | null): string | null {
  const cityValue=String(city || '').trim();
  const stateValue=String(state || '').trim().toUpperCase();
  if(cityValue && /^[A-Z]{2}$/.test(stateValue)) return cityValue+'/'+stateValue;
  const value=String(address || '').trim();if(!value)return null;
  const states:Record<string,string>={
    'espírito santo':'ES','espirito santo':'ES','minas gerais':'MG',
    'rio de janeiro':'RJ','são paulo':'SP','sao paulo':'SP','bahia':'BA',
    'paraná':'PR','parana':'PR','pernambuco':'PE','rio grande do sul':'RS',
    'santa catarina':'SC','goiás':'GO','goias':'GO','distrito federal':'DF',
    'rio grande do norte':'RN','ceará':'CE','ceara':'CE','pará':'PA','para':'PA',
    'mato grosso':'MT','mato grosso do sul':'MS','alagoas':'AL','amazonas':'AM',
    'rondônia':'RO','rondonia':'RO','maranhão':'MA','maranhao':'MA','piauí':'PI',
    'piaui':'PI','paraíba':'PB','paraiba':'PB','sergipe':'SE','acre':'AC',
    'tocantins':'TO','roraima':'RR','amapá':'AP','amapa':'AP'
  };
  for(const segment of value.split(',').map(x=>x.trim()).reverse()){
    const m=segment.match(/^(.+?)\s*[-–]\s*(.+)$/);if(!m)continue;
    const city=m[1].trim().replace(/^(?:município|cidade)\s+de\s+/i,'');
    const raw=m[2].trim().toLocaleLowerCase('pt-BR');
    const state=states[raw]||(/^[a-z]{2}$/.test(raw)?raw.toUpperCase():'');
    if(city.length>=2&&state&&!/[<>\/\d]/.test(city))return city+'/'+state;
  }
  const fallback=value.match(/(?:^|,)\s*([^,\/\d<>]{2,75})\s*\/\s*([A-Z]{2})(?:,|$)/);
  return fallback?fallback[1].trim()+'/'+fallback[2]:null;
}


// A comarca override only changes the court heading, never the client's address.
const BRAZILIAN_UFS=new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
export function parseExecutionComarca(value:unknown):string|null {
  if(typeof value!=='string'||value.length>120||/[\x00-\x1f\x7f]/.test(value))return null;
  const match=value.trim().normalize('NFC').match(/^([A-Za-zÀ-ÖØ-öø-ÿ .’'\-]{2,100})\s*\/\s*([a-z]{2})$/i);
  if(!match)return null;
  const city=match[1].trim().replace(/ +/g,' ');
  const uf=match[2].toUpperCase();
  if(!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(city)||city.length<2||!BRAZILIAN_UFS.has(uf))return null;
  return city+'/'+uf;
}
export function executionComarcaKey(value:string|null|undefined):string {
  return (value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim()
    .replace(/\s*\/\s*/g,'/').replace(/\s+/g,' ').toLocaleLowerCase('pt-BR');
}
export function executionComarcaOptions(values:(string|null|undefined)[]):string[] {
  const options=new Map<string,string>();
  for(const value of values){
    const key=executionComarcaKey(value);
    if(value&&key&&!options.has(key))options.set(key,value.trim());
  }
  return Array.from(options.values()).sort((a,b)=>a.localeCompare(b,'pt-BR'));
}
export function matchesExecutionComarca(value:string|null|undefined, filter:string):boolean {
  return filter==='all'||executionComarcaKey(value)===filter;
}

