export const dynamic = 'force-dynamic';

import { PageHeader } from '@/components/PageHeader';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { ExecutionsBuilder } from '@/components/ExecutionsBuilder';
import { extractClientComarca, missingExecutionFields, isOverdueCollectible, isOutstandingCollectible, todayInBrazil, type ExecutionClient, type ExecutionInstallment, type ExecutionRecord, type ExecutionReceipt } from '@/lib/executionShared';

export default async function ExecucoesPage() {
  const { profile } = await getCurrentProfile();
  const db = createAdminSupabase();
  const lawFirm = profile.law_firm_id;
  async function allRows(table:string,columns:string) {
    const data:any[]=[];
    for(let start=0;;start+=1000) {
      const result=await db.from(table).select(columns).eq('law_firm_id',lawFirm).order('id').range(start,start+999);
      if(result.error)throw result.error;
      data.push(...(result.data||[]));
      if(!result.data||result.data.length<1000)return data;
    }
  }
  let c:any[],f:any[],p:any[],history:ExecutionRecord[],receipts:ExecutionReceipt[];
  try {
    [c,f,p,history,receipts]=await Promise.all([
      allRows('clients','id,name,nationality,naturalidade,civil_status,profession,rg,rg_uf,doc,address,city,state,postal_code,contract_signed_on,contract_total_amount,contract_installment_count'),
      allRows('financial_contracts','id,client_id,description'),
      allRows('financial_installments','id,contract_id,amount,due_date,status,paid_at'),
      allRows('execution_records','id,client_id,client_name,comarca,registered_at,last_generated_at,generation_count,last_total_cents,last_installment_count,protocolled_at'),
      allRows('execution_receipts','id,execution_record_id,amount_cents,receipt_date,created_at'),
    ]);
  } catch {
    return <div>
      <PageHeader title="Execuções Judiciais" />
      <section className="card p-5 text-red-700">Não foi possível carregar as execuções. Atualize a página e tente novamente.</section>
    </div>;
  }
  const today = todayInBrazil();
  const contractMap = new Map(f.map(x => [String(x.id), { clientId: String(x.client_id || ''), description: x.description || 'Parcela contratual' }]));
  const outstanding: ExecutionInstallment[] = p.map(item => {
    const contract = contractMap.get(String(item.contract_id));
    return {
      id: String(item.id), contract_id: String(item.contract_id), client_id: contract?.clientId || '',
      description: contract?.description || '', amount: Number(item.amount),
      due_date: item.due_date, status: item.status, paid_at: item.paid_at,
    };
  }).filter(row => row.client_id && isOutstandingCollectible(row,today));
  const byClient = new Map<string, ExecutionInstallment[]>();
  outstanding.forEach(item => byClient.set(item.client_id, [...(byClient.get(item.client_id) || []), item]));
  const allClients = (c as ExecutionClient[]).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
  const clientById=new Map(allClients.map(client=>[client.id,client]));
  const displayHistory=history.map(record=>{
    if(record.comarca?.trim()||!record.client_id)return record;
    const client=clientById.get(record.client_id);
    return client?{...record,comarca:extractClientComarca(client.address,client.city,client.state)}:record;
  });
  // Clientes com 1+ parcela vencida sempre aparecem; campos obrigatórios são
  // conferidos separadamente no formulário e na API de geração.
  const eligible = allClients.filter(client =>
    (byClient.get(client.id) || []).filter(row => isOverdueCollectible(row,today)).length >= 1
  ).sort((a,b) => Number(missingExecutionFields(a).length > 0) - Number(missingExecutionFields(b).length > 0));
  const eligibleIds = new Set(eligible.map(x => x.id));

  return <div>
    <PageHeader title="Execuções Judiciais" />
    <ExecutionsBuilder
      clients={eligible}
      installments={outstanding.filter(row => eligibleIds.has(row.client_id))}
      history={displayHistory}
      receipts={receipts}
      clientOptions={allClients.map(client=>({id:client.id,name:client.name}))}
      today={today}
      withoutOverdueCount={allClients.length - eligible.length}
    />
  </div>;
}

