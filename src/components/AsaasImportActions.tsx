'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Trash2, Upload } from 'lucide-react';
import type { AsaasProgress } from '@/lib/asaasProgress';

type Service = { id: string; name: string; active?: boolean };
type Operation = 'import' | 'aic' | 'deduplicate';
type Source = 'auto' | 'asaas' | 'aic';

function Progress({ progress }: { progress: AsaasProgress }) {
  const measurable = typeof progress.total === 'number' && typeof progress.completed === 'number';
  const percent = measurable ? (progress.total === 0 ? 100 : Math.floor(progress.completed! / progress.total! * 100)) : undefined;
  return <div className="asaas-progress mt-4" role="status" aria-live="polite">
    <div className="flex items-center justify-between gap-2 text-xs font-semibold">
      <span>{progress.stage}</span>
      {measurable && <span>{progress.completed} de {progress.total} · {percent}%</span>}
    </div>
    <progress className="asaas-progress-bar" aria-label={progress.stage} max={100} value={percent} />
  </div>;
}

export function AsaasImportActions({ services }: { services: Service[] }) {
  const [source, setSource] = useState<Source>('auto');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [progress, setProgress] = useState<AsaasProgress>({ stage: 'Iniciando' });
  const [error, setError] = useState('');
  const lock = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>, kind: Operation) {
    event.preventDefault();
    if (lock.current) return;
    if (kind === 'deduplicate' && !window.confirm('Limpar duplicações existentes?')) return;
    const body = new FormData(event.currentTarget);
    lock.current = true;
    setOperation(kind);
    setError('');
    setProgress({ stage: 'Iniciando' });
    try {
      const response = await fetch(kind === 'aic' ? '/api/aic/import' : '/api/asaas/' + kind, { method: 'POST', body, headers: { Accept: 'application/x-ndjson' } });
      if (response.redirected) {
        window.location.assign(response.url);
        return;
      }
      if (!response.ok) {
        if (response.status === 413) throw new Error('O arquivo excede o limite permitido. Para AIC, selecione uma planilha de até 4 MB.');
        if (response.status === 403) throw new Error('Operação não autorizada. Atualize a página e tente novamente.');
        if (response.status === 401) throw new Error('Sessão indisponível. Entre novamente e tente importar.');
        throw new Error('A operação retornou erro (HTTP ' + response.status + '). Confira o histórico antes de tentar novamente.');
      }
      if (!response.body || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
        throw new Error('Não foi possível acompanhar a operação. Confira o histórico antes de tentar novamente.');
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      let result = '';
      while (true) {
        const { value, done } = await reader.read();
        pending += decoder.decode(value, { stream: !done });
        const lines = pending.split('\n');
        pending = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const message = JSON.parse(line);
          if (message.type === 'progress') setProgress(message);
          if (message.type === 'error') throw new Error(message.message);
          if (message.type === 'result') result = message.location;
        }
        if (done) break;
      }
      if (!result.startsWith('/app/integracoes/asaas/importar?')) throw new Error('Resultado não recebido. Confira o histórico antes de tentar novamente.');
      window.location.assign(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível acompanhar a operação.');
      lock.current = false;
      setOperation(null);
    }
  }

  return <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
    <section className="card p-5">
      <h2 className="text-lg font-black">Importar arquivo</h2>
      <form action={source === 'aic' ? '/api/aic/import' : '/api/asaas/import'} method="post" encType="multipart/form-data" onSubmit={e => void submit(e, source === 'aic' ? 'aic' : 'import')} className="mt-4 space-y-4">
        <fieldset disabled={!!operation} className="space-y-4">
          <label className="block"><span className="label">Origem</span>
            <select className="input mt-1" value={source} onChange={e => setSource(e.target.value as Source)}>
              <option value="auto">Detectar automaticamente</option>
              <option value="asaas">Asaas</option>
              <option value="aic">Planilha AIC</option>
            </select>
          </label>
          <label className="block"><span className="label">{source === 'aic' ? 'Planilha AIC (Dados Contrato)' : source === 'auto' ? 'Arquivo de importação' : 'Arquivo do Asaas'}</span><input key={source} type="file" name="file" accept={source === 'aic' ? '.xlsx,.xls' : '.csv,.xlsx,.xls'} required className="input mt-1" /></label>
          {source === 'aic' ? <>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="create_missing_clients" value="true" />Criar clientes inexistentes</label>
            <p className="text-xs opacity-75">Atualiza dados cadastrais e contratuais existentes e preenche os vazios. Cobranças e pagamentos são preservados.</p>
          </> : <>
            <div className="grid gap-3 md:grid-cols-2">
              <label><span className="label">Tipo de importação</span><select className="input mt-1" name="import_type" defaultValue="auto"><option value="auto">Clientes e cobranças</option><option value="clients">Somente clientes</option><option value="payments">Somente cobranças</option></select></label>
              <label><span className="label">Serviço padrão</span><select className="input mt-1" name="service_id" defaultValue=""><option value="">Sem serviço padrão</option>{services.map(s => <option key={s.id} value={s.id}>{s.name}{s.active === false ? ' (inativo)' : ''}</option>)}</select></label>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="create_missing_clients" value="true" defaultChecked />Criar clientes inexistentes</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="update_existing_clients" value="true" defaultChecked />Atualizar clientes existentes</label>
          </>}
          <button type="submit" className="btn btn-primary"><Upload size={15} />{operation === 'import' || operation === 'aic' ? 'Importando…' : 'Importar'}</button>
        </fieldset>
      </form>
      {(operation === 'import' || operation === 'aic') && <Progress progress={progress}/>}
    </section>
    <section className="card p-5 self-start">
      <h2 className="text-lg font-black mb-4">Duplicações</h2>
      <form action="/api/asaas/deduplicate" method="post" onSubmit={e => void submit(e, 'deduplicate')}>
        <button type="submit" disabled={!!operation} className="btn btn-secondary w-full"><Trash2 size={15}/>{operation === 'deduplicate' ? 'Limpando…' : 'Limpar duplicações'}</button>
      </form>
      {operation === 'deduplicate' && <Progress progress={progress}/>}
    </section>
    {error && <div className="card p-3 text-sm text-red-700 lg:col-span-2" role="alert">{error}</div>}
  </div>;
}

