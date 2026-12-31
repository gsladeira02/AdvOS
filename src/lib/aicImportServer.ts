import 'server-only';
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { getCurrentAdminProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import type { ReportAsaasProgress } from '@/lib/asaasProgress';
import { assertContentLength, publicErrorMessage } from '@/lib/security';
import { parseAicRows, planAicImport, type AicExisting } from '@/lib/aicImport';
import { AIC_MAX_FILE_BYTES, AIC_MAX_REQUEST_BYTES } from '@/lib/importLimits';

const MAX_ROWS = 20000;

function redirect(req: Request, params: Record<string, string | number>) {
  const url = new URL('/app/integracoes/asaas/importar', req.url);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  return NextResponse.redirect(url, 303);
}
function sheetKey(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
// Stable IDs make simultaneous imports from two AIC tabs idempotent.
function aicClientId(lawFirmId: string, doc: string) {
  const hex = createHash('sha256').update('advos:aic:' + lawFirmId + ':' + doc).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), '5' + hex.slice(13, 16), '8' + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}
async function loadClients(db: ReturnType<typeof createAdminSupabase>, lawFirmId: string) {
  const rows: AicExisting[] = [];
  for (let from = 0;; from += 1000) {
    const { data, error } = await db.from('clients')
      .select('id,name,doc,civil_status,profession,rg,rg_uf,address,city,state,postal_code,phone,whatsapp,email,nationality,naturalidade,contract_signed_on,contract_total_amount,contract_installment_count,updated_at')
      .eq('law_firm_id', lawFirmId).order('id').range(from, from + 999);
    if (error) throw error;
    rows.push(...((data || []) as AicExisting[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}
export function isAicWorkbook(buffer: Buffer): boolean {
  try {
    const index = XLSX.read(buffer, { type: 'buffer', bookSheets: true });
    if (index.SheetNames.some(name => sheetKey(name) === 'dadoscontrato')) return true;
    const compiled = index.SheetNames.find(name => sheetKey(name) === 'compilado');
    if (!compiled) return false;
    const book = XLSX.read(buffer, { type: 'buffer', sheets: [compiled], sheetRows: 20 });
    return XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[compiled], { header: 1, raw: true })
      .some(row => row.map(value => sheetKey(String(value ?? ''))).includes('nomeautor1')
        && row.map(value => sheetKey(String(value ?? ''))).includes('cpfautor1'));
  } catch { return false; }
}
export async function importAic(req: Request, { profile, session }: Pick<Awaited<ReturnType<typeof getCurrentAdminProfile>>, 'profile' | 'session'>, report: ReportAsaasProgress,
  supplied?: { form: FormData; buffer: Buffer; existingOnly: boolean }) {
  const db = createAdminSupabase(), lawFirm = String(profile.law_firm_id);
  let batchId: string | null = null, inserted = 0, updated = 0, ignored = 0;
  const issues: string[] = [];
  const recordHistory = async () => {
    if (batchId) {
      const { error } = await db.from('asaas_import_batches').update({
        inserted_clients: inserted, updated_clients: updated, skipped_rows: ignored,
        errors: issues.slice(0, 200), inserted_payments: 0, updated_payments: 0,
      }).eq('law_firm_id', lawFirm).eq('id', batchId);
      if (error) throw error;
    }
  };
  try {
    report({ stage: 'Recebendo planilha AIC' });
    assertContentLength(req, AIC_MAX_REQUEST_BYTES);
    const form = supplied?.form || await req.formData(), file = form.get('file');
    if (!(file instanceof File) || !/\.(?:xlsx|xls)$/i.test(file.name) || !file.size || file.size > AIC_MAX_FILE_BYTES)
      return redirect(req, { erro: 'Envie uma planilha AIC XLSX ou XLS de até 4 MB.' });
    report({ stage: 'Lendo planilha AIC' });
    const buffer = supplied?.buffer || Buffer.from(await file.arrayBuffer());
    const index = XLSX.read(buffer, { type: 'buffer', bookSheets: true });
    const source = index.SheetNames.find(n => sheetKey(n) === 'dadoscontrato')
      || index.SheetNames.find(n => sheetKey(n) === 'compilado');
    if (!source) return redirect(req, { erro: 'Planilha AIC inválida: aba Dados Contrato não encontrada.' });
    // Read only the selected contractual sheet, never the unrelated form sheets.
    const book = XLSX.read(buffer, { type: 'buffer', sheets: [source], cellDates: false, sheetRows: MAX_ROWS + 2 });
    const sheet = book.Sheets[source];
    if (!sheet) return redirect(req, { erro: 'Não foi possível ler os dados contratuais da planilha.' });
    const fullRange = sheet['!fullref'] || sheet['!ref'];
    if (fullRange && XLSX.utils.decode_range(fullRange).e.r > MAX_ROWS)
      return redirect(req, { erro: 'A planilha excede o limite de 20.000 linhas.' });
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null, blankrows: true, range: 0 });
    const parsed = parseAicRows(matrix, !!book.Workbook?.WBProps?.date1904, sheetKey(source) === 'compilado');
    if (!parsed.total) return redirect(req, { erro: 'Nenhum cadastro encontrado na planilha AIC.' });
    report({ stage: 'Conferindo CPFs e cadastros' });
    const existing = await loadClients(db, lawFirm);
    const plan = planAicImport(parsed.rows, existing, {
      createMissing: !supplied?.existingOnly && form.get('create_missing_clients') === 'true',
      // All AIC imports refresh existing fields with valid source values.
      // Empty/invalid spreadsheet cells are never included in the update plan.
      overwrite: true,
    });
    ignored = parsed.ignored + plan.ignored;
    issues.push(...[...parsed.issues, ...plan.issues].map(issue => `Linha ${issue.line}: ${issue.message}`));
    const batch = await db.from('asaas_import_batches').insert({
      law_firm_id: lawFirm, file_name: file.name.slice(0, 250), import_type: 'aic',
      inserted_clients: 0, updated_clients: 0, inserted_payments: 0, updated_payments: 0,
      skipped_rows: ignored, errors: issues.slice(0, 200),
    }).select('id').single();
    if (batch.error) throw batch.error;
    batchId = batch.data.id;
    report({ stage: 'Preenchendo cadastros', completed: ignored, total: parsed.total });
    let done = ignored;
    // Bounded batches avoid excessive concurrency and keep the progress responsive.
    for (let from = 0; from < plan.plans.length; from += 8) {
      await Promise.all(plan.plans.slice(from, from + 8).map(async item => {
        try {
          if (item.id) {
            let q = db.from('clients').update({ ...item.fields, updated_at: new Date().toISOString() })
              .eq('id', item.id).eq('law_firm_id', lawFirm);
            if (item.expectedUpdatedAt) q = q.eq('updated_at', item.expectedUpdatedAt);
            const result = await q.select('id').maybeSingle();
            if (result.error || !result.data) throw new Error('Cadastro alterado por outra operação ou indisponível; importe novamente.');
            updated++;
          } else {
            // Nationality is NOT NULL in the existing schema; empty means unknown,
            // rather than assuming nationality from a CPF.
            const result = await db.from('clients').insert({
              id: aicClientId(lawFirm, item.fields.doc!), law_firm_id: lawFirm,
              client_type: 'pessoa física', nationality: '', ...item.fields,
            }).select('id').single();
            if (result.error) throw new Error('Não foi possível criar o cadastro; possível cadastro simultâneo.');
            inserted++;
          }
        } catch (error) {
          ignored++;
          issues.push(`Linha ${item.line}: ${publicErrorMessage(error, 'Não foi possível salvar o cadastro.')}`);
        } finally {
          report({ stage: 'Preenchendo cadastros', completed: ++done, total: parsed.total });
        }
      }));
      if ((from + 8) % 80 === 0) await recordHistory();
    }
    report({ stage: 'Salvando histórico' });
    await recordHistory();
    await db.from('activity_logs').insert({
      law_firm_id: lawFirm, auth_user_id: session.user.id, action: 'importou_planilha_aic',
      entity: 'asaas_import_batches', entity_id: batchId,
    });
    return redirect(req, { ok: 1, aic: 1, clientes_criados: inserted, clientes_atualizados: updated,
      cobrancas_criadas: 0, cobrancas_atualizadas: 0, ignoradas: ignored,
      sem_cadastro: plan.unmatched, sem_alteracao: plan.unchanged, ocorrencias: issues.length });
  } catch (error) {
    try { await recordHistory(); } catch { /* history may be unavailable */ }
    return redirect(req, { erro: publicErrorMessage(error, 'Não foi possível concluir a importação AIC. Confira o histórico.') });
  }
}
