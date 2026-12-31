export const dynamic = 'force-dynamic';

import Link from 'next/link';
import { PageHeader } from '@/components/PageHeader';
import { getCurrentAdminProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { dateBR } from '@/lib/utils';
import { ServerTablePagination } from '@/components/ServerTablePagination';
import { parseServerPagination } from '@/lib/pagination';
import { AsaasImportActions } from '@/components/AsaasImportActions';

function qs(v?: string | string[]) {
  const value = Array.isArray(v) ? v[0] : v;
  return decodeURIComponent(value || '').replace(/\+/g, ' ');
}

function importTypeLabel(value?: string) {
  const labels: Record<string, string> = { auto: 'Clientes e cobranças', clients: 'Somente clientes', payments: 'Somente cobranças', aic: 'Planilha AIC' };
  return labels[String(value || '')] || value || '-';
}

export default async function ImportarAsaas({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { profile } = await getCurrentAdminProfile();
  const admin = createAdminSupabase();
  const { page, pageSize, from, to } = parseServerPagination(query);

  const [servicesRes, batchesRes] = await Promise.all([
    admin.from('legal_services').select('id,name,active').eq('law_firm_id', profile.law_firm_id).order('name'),
    admin
      .from('asaas_import_batches')
      .select('id,file_name,import_type,inserted_clients,updated_clients,inserted_payments,updated_payments,skipped_rows,errors,created_at', { count: 'exact' })
      .eq('law_firm_id', profile.law_firm_id)
      .order('created_at', { ascending: false })
      .range(from, to),
  ]);

  return (
    <div>
      <PageHeader
        title="Importar"
      />

      {query?.ok && (
        <section className="card mb-6 border-green-200 bg-green-50 p-4 text-sm text-green-800">
          <b>Importação concluída.</b>{' '}
          Clientes criados: {query.clientes_criados || 0}. Clientes atualizados: {query.clientes_atualizados || 0}. {query.aic ? <>Sem cadastro correspondente: {query.sem_cadastro || 0}. Já atualizados: {query.sem_alteracao || 0}. Ocorrências: {query.ocorrencias || 0}.</> : <>Cobranças criadas: {query.cobrancas_criadas || 0}. Cobranças atualizadas: {query.cobrancas_atualizadas || 0}.</>} Linhas ignoradas: {query.ignoradas || 0}.
        </section>
      )}

      {query?.erro && (
        <section className="card mb-6 border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <b>Erro na importação:</b> {qs(query.erro)}
        </section>
      )}

      {query?.limpeza && (
        <section className="card mb-6 border-green-200 bg-green-50 p-4 text-sm text-green-800">
          <b>Limpeza concluída.</b>{' '}
          Cobranças duplicadas removidas: {query.cobrancas_removidas || 0}. Contratos vazios removidos: {query.contratos_removidos || 0}. Clientes duplicados mesclados: {query.clientes_mesclados || 0}.
          {Number(query.clientes_ignorados || 0) > 0 && <> {query.clientes_ignorados} cliente(s) foram preservados por vínculo ou divergência de identidade.</>}
          {Number(query.cobrancas_ignoradas || 0) > 0 && <> {query.cobrancas_ignoradas} cobrança(s) foram preservadas por divergência ou vínculo.</>}
        </section>
      )}

      {query?.erro_limpeza && (
        <section className="card mb-6 border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <b>Erro na limpeza:</b> {qs(query.erro_limpeza)}
        </section>
      )}

      <AsaasImportActions services={servicesRes.data || []} />

      <section className="card mt-6 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-black">Últimas importações</h2>
          <Link href="/app/integracoes" className="btn btn-secondary py-2 text-sm">Voltar para Integrações</Link>
        </div>

        <div className="table-responsive mt-4">
          <table className="table min-w-[900px]">
            <thead>
              <tr>
                <th>Data</th>
                <th>Arquivo</th>
                <th>Tipo</th>
                <th>Clientes</th>
                <th>Cobranças</th>
                <th>Ignoradas</th>
                <th>Erros</th>
              </tr>
            </thead>
            <tbody>
              {(batchesRes.data || []).map((b: any) => (
                <tr key={b.id}>
                  <td>{dateBR(String(b.created_at || '').slice(0, 10))}</td>
                  <td><span className="break-safe">{b.file_name || '-'}</span></td>
                  <td>{importTypeLabel(b.import_type)}</td>
                  <td>{Number(b.inserted_clients || 0)} criados / {Number(b.updated_clients || 0)} atualizados</td>
                  <td>{Number(b.inserted_payments || 0)} criadas / {Number(b.updated_payments || 0)} atualizadas</td>
                  <td>{Number(b.skipped_rows || 0)}</td>
                  <td>{Array.isArray(b.errors) && b.errors.length ? <details><summary className="cursor-pointer">{b.errors.length} {b.errors.length === 1 ? 'ocorrência' : 'ocorrências'}</summary><ul className="mt-2 space-y-1 text-xs max-h-48 overflow-y-auto">{b.errors.map((error: unknown, i: number) => <li key={i} className="break-safe">{String(error)}</li>)}</ul></details> : '-'}</td>
                </tr>
              ))}
              {!batchesRes.data?.length && <tr><td colSpan={7} className="text-slate-500">Nenhuma importação registrada.</td></tr>}
            </tbody>
          </table>
        </div>
        <ServerTablePagination basePath="/app/integracoes/asaas/importar" page={page} pageSize={pageSize} totalItems={batchesRes.count || 0} />
      </section>
    </div>
  );
}

