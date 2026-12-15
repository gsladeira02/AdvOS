export const dynamic = 'force-dynamic';

import Link from 'next/link';
import { Folder, FolderOpen, FileText, Search, Users } from 'lucide-react';
import { PageHeader } from '@/components/PageHeader';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';

export default async function CentralArquivos({ searchParams }: { searchParams?: Promise<Record<string, string>> }) {
  const query = await searchParams;
  const term = String(query?.q || '').trim();
  const { profile } = await getCurrentProfile();
  const admin = createAdminSupabase();

  const [clientsRes, documentsRes] = await Promise.all([
    admin.from('clients').select('id,name,doc').eq('law_firm_id', profile.law_firm_id).order('name', { ascending: true }),
    admin.from('documents').select('id,client_id,title,created_at').eq('law_firm_id', profile.law_firm_id).order('created_at', { ascending: false }),
  ]);

  const clients = clientsRes.data || [];
  const documents = documentsRes.data || [];
  const counts = new Map<string, number>();
  const latest = new Map<string, string>();
  for (const document of documents) {
    if (!document.client_id) continue;
    const id = String(document.client_id);
    counts.set(id, (counts.get(id) || 0) + 1);
    if (!latest.has(id) && document.created_at) latest.set(id, document.created_at);
  }

  const normalizedTerm = term.toLocaleLowerCase('pt-BR');
  const visibleClients = clients.filter((client: any) =>
    !normalizedTerm ||
    String(client.name || '').toLocaleLowerCase('pt-BR').includes(normalizedTerm) ||
    String(client.doc || '').toLocaleLowerCase('pt-BR').includes(normalizedTerm)
  );
  const totalFiles = documents.length;

  return (
    <div className="space-y-5">
      <PageHeader title="Central de arquivos" subtitle="Todas as pastas dos clientes em um único lugar." />
      <section className="grid gap-3 sm:grid-cols-3">
        <div className="card flex items-center gap-3 p-4">
          <span className="rounded-xl bg-blue-50 p-3 text-blue-700"><FolderOpen size={21} /></span>
          <div><p className="text-xs font-semibold text-slate-500">Pastas de clientes</p><p className="text-2xl font-black text-slate-900">{clients.length}</p></div>
        </div>
        <div className="card flex items-center gap-3 p-4">
          <span className="rounded-xl bg-emerald-50 p-3 text-emerald-700"><FileText size={21} /></span>
          <div><p className="text-xs font-semibold text-slate-500">Arquivos registrados</p><p className="text-2xl font-black text-slate-900">{totalFiles}</p></div>
        </div>
        <div className="card flex items-center gap-3 p-4">
          <span className="rounded-xl bg-violet-50 p-3 text-violet-700"><Users size={21} /></span>
          <div><p className="text-xs font-semibold text-slate-500">Clientes com arquivos</p><p className="text-2xl font-black text-slate-900">{counts.size}</p></div>
        </div>
      </section>

      <section className="card p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="text-lg font-black text-slate-900">Pastas dos clientes</h2><p className="text-sm text-slate-500">Selecione uma pasta para consultar, enviar ou organizar os documentos.</p></div>
          <form action="/app/documentos" method="get" className="flex w-full gap-2 sm:max-w-sm">
            <label className="relative min-w-0 flex-1">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className="input w-full pl-9" type="search" name="q" defaultValue={term} placeholder="Buscar cliente ou CPF/CNPJ" />
            </label>
            <button className="btn btn-secondary" type="submit">Buscar</button>
          </form>
        </div>

        {clientsRes.error || documentsRes.error ? (
          <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">Não foi possível carregar todas as pastas. Atualize a página ou tente novamente.</p>
        ) : visibleClients.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visibleClients.map((client: any) => {
              const count = counts.get(String(client.id)) || 0;
              return (
                <Link key={client.id} href={`/app/clientes/${client.id}`} className="group flex min-w-0 items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-blue-300 hover:bg-blue-50/40">
                  <span className="shrink-0 rounded-xl bg-amber-50 p-3 text-amber-700 transition group-hover:bg-amber-100"><Folder size={23} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-slate-900">{client.name}</span>
                    <span className="mt-1 block truncate text-xs text-slate-500">{client.doc || 'Sem CPF/CNPJ cadastrado'}</span>
                    <span className="mt-2 block text-xs font-semibold text-slate-600">{count} {count === 1 ? 'arquivo' : 'arquivos'}</span>
                  </span>
                  <FolderOpen size={17} className="shrink-0 text-slate-400 group-hover:text-blue-700" />
                </Link>
              );
            })}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center">
            <FolderOpen size={30} className="mx-auto text-slate-400" />
            <p className="mt-3 font-bold text-slate-800">{term ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado'}</p>
            <p className="mt-1 text-sm text-slate-500">{term ? 'Tente outro nome ou documento.' : 'As pastas dos clientes aparecerão aqui após o cadastro.'}</p>
          </div>
        )}
      </section>
    </div>
  );
}
