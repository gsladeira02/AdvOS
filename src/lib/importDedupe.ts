export function strongGroups<T extends { id: string }>(rows: T[], keysFor: (row: T) => string[]) {
  const parents = new Map(rows.map(row => [row.id, row.id]));
  const find = (id: string): string => {
    let root = id;
    while (parents.get(root) !== root) root = parents.get(root)!;
    while (parents.get(id) !== id) { const next = parents.get(id)!; parents.set(id, root); id = next; }
    return root;
  };
  const byKey = new Map<string, string>();
  for (const row of rows) for (const key of keysFor(row).filter(Boolean)) {
    const previous = byKey.get(key);
    if (previous) parents.set(find(row.id), find(previous)); else byKey.set(key, row.id);
  }
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const root = find(row.id);
    (groups.get(root) || (groups.set(root, []), groups.get(root)!)).push(row);
  }
  return Array.from(groups.values()).filter(group => group.length > 1);
}
const str = (v: unknown) => String(v ?? '').trim();
const digits = (v: unknown) => str(v).replace(/\D/g, '');
const unique = (values: string[]) => new Set(values.filter(Boolean)).size;
const nameKey = (value: unknown) => str(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
function validDoc(doc: string) {
  if (/^(\d)\1+$/.test(doc)) return false;
  if (doc.length === 11) {
    for (const n of [9,10]) {
      let sum=0;
      for (let i=0;i<n;i++) sum+=Number(doc[i])*(n+1-i);
      if ((sum*10%11)%10!==Number(doc[n])) return false;
    }
    return true;
  }
  if (doc.length !== 14) return false;
  for (const n of [12,13]) {
    let sum=0;
    for(let i=0;i<n;i++) sum+=Number(doc[i])*((n-i-1)%8+2);
    const remainder=sum%11;
    if ((remainder<2?0:11-remainder)!==Number(doc[n])) return false;
  }
  return true;
}
export type DedupeClient = { id: string; name?: string | null; doc?: string | null; asaas_customer_id?: string | null };
export function clientKeys(row: DedupeClient) {
  const doc = digits(row.doc), asa = str(row.asaas_customer_id);
  return [asa ? 'asaas:' + asa : '', validDoc(doc) ? 'doc:' + doc : ''];
}
export function clientGroupIsSafe(group: DedupeClient[]) {
  // A bridge between two distinct CPFs or Asaas accounts is not evidence that
  // they are the same person. Leave it to manual review.
  return unique(group.map(c => digits(c.doc))) <= 1 && unique(group.map(c => str(c.asaas_customer_id))) <= 1
    && unique(group.map(c => nameKey(c.name))) <= 1;
}
export type DedupePayment = { id: string; external_id?: string | null; import_key?: string | null; status?: string | null;
  paid_at?: string | null; amount?: number | string | null; due_date?: string | null;
  updated_at?: string | null; created_at?: string | null; contract_id?: string | null };
export function paymentKeys(row: DedupePayment) {
  return [str(row.external_id) ? 'external:' + str(row.external_id) : '', str(row.import_key) ? 'import:' + str(row.import_key) : ''];
}
function paid(row: DedupePayment) {
  return !!row.paid_at || /^(pago|recebido|confirmado|paid|received|confirmed|receivedincash)$/i.test(str(row.status));
}
function cancelled(row: DedupePayment) {
  return /^(cancelado|cancelada|cancelled|canceled|refunded|estornado)$/i.test(str(row.status));
}
export function paymentGroupIsSafe(group: DedupePayment[]) {
  return unique(group.map(x => str(x.external_id))) <= 1
    && unique(group.map(x => str(x.import_key))) <= 1
    && unique(group.map(x => x.amount == null ? '' : String(Number(x.amount)))) <= 1
    && unique(group.map(x => str(x.due_date))) <= 1
    && unique(group.map(x => str(x.paid_at))) <= 1
    && !(group.some(paid) && group.some(cancelled));
}
export function preferredPayment<T extends DedupePayment>(group: T[]) {
  const time = (row: T) => Date.parse(row.updated_at || row.created_at || '') || 0;
  return [...group].sort((a, b) => Number(paid(b)) - Number(paid(a)) || Number(!!b.paid_at) - Number(!!a.paid_at) || time(b) - time(a) || a.id.localeCompare(b.id))[0];
}
