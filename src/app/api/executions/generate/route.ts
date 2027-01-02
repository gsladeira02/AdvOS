import { NextResponse } from 'next/server';
import { zipSync } from 'fflate';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import {
  missingExecutionFields, isOverdueCollectible, isOutstandingCollectible, extractClientComarca, parseExecutionComarca, todayInBrazil,
  type ExecutionClient, type ExecutionInstallment,
} from '@/lib/executionShared';
import { renderExecution } from '@/lib/executionDocuments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeFilename(name:string) {
  const safe=name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[\\/<>:"|?*\x00-\x1F]/g,' ').replace(/\s+/g,' ').trim().slice(0,110);
  return safe || 'Cliente';
}

export async function POST(req:Request) {
  try {
    const { profile } = await getCurrentProfile();
    const form=await req.json();
    if(!form || form.confirmed!==true || !Array.isArray(form.selections) ||
      form.selections.length<1 || form.selections.length>200) {
      return NextResponse.json({error:'Selecione de 1 a 200 clientes e confirme o cálculo.'},{status:400});
    }
    // A single, user-defined contract fine applies once per selected client.
    // This is not multiplied by the number of outstanding installments.
    const additionalFineCents=form.additionalFineCents;
    if(typeof additionalFineCents!=='number'||!Number.isSafeInteger(additionalFineCents)||
      additionalFineCents<0||additionalFineCents>1000000000) {
      return NextResponse.json({error:'Multa contratual inválida.'},{status:400});
    }
    const selected:{id:string;comarca:string|null}[]=[];
    for(const item of form.selections){
      if(!item||typeof item!=='object'||typeof item.clientId!=='string'||!uuidPattern.test(item.clientId))
        return NextResponse.json({error:'Cliente inválido.'},{status:400});
      const comarca=item.comarca===undefined||item.comarca===null?null:parseExecutionComarca(item.comarca);
      if(item.comarca!==undefined&&item.comarca!==null&&!comarca)
        return NextResponse.json({error:'Comarca inválida. Informe Cidade/UF.'},{status:400});
      selected.push({id:item.clientId,comarca});
    }
    const ids=selected.map(x=>x.id);
    if(new Set(ids).size!==ids.length) return NextResponse.json({error:'Clientes repetidos na seleção.'},{status:400});

    const db=createAdminSupabase();
    const firm=profile.law_firm_id;
    const clientResult=await db.from('clients')
      .select('id,name,nationality,naturalidade,civil_status,profession,rg,rg_uf,doc,address,city,state,postal_code,contract_signed_on,contract_total_amount,contract_installment_count')
      .eq('law_firm_id',firm).in('id',ids);
    if(clientResult.error || (clientResult.data||[]).length!==ids.length) {
      return NextResponse.json({error:'Não foi possível conferir todos os clientes selecionados.'},{status:400});
    }
    const clients=new Map((clientResult.data as ExecutionClient[]).map(x=>[x.id,x]));
    const contracts=await db.from('financial_contracts').select('id,client_id,description')
      .eq('law_firm_id',firm).in('client_id',ids);
    if(contracts.error)throw Error('Falha ao consultar contratos financeiros.');
    const contractIds=(contracts.data||[]).map(x=>String(x.id));
    if(!contractIds.length)return NextResponse.json({error:'Nenhum contrato financeiro encontrado.'},{status:400});
    const installmentsRes=await db.from('financial_installments')
      .select('id,contract_id,amount,due_date,status,paid_at')
      .eq('law_firm_id',firm).in('contract_id',contractIds);
    if(installmentsRes.error)throw Error('Falha ao consultar parcelas financeiras.');
    const cMap=new Map((contracts.data||[]).map(x=>[String(x.id),{clientId:String(x.client_id),description:String(x.description||'Parcela contratual')}]));
    const byClient=new Map<string,ExecutionInstallment[]>();
    const today=todayInBrazil();
    for(const item of installmentsRes.data||[]) {
      const relation=cMap.get(String(item.contract_id));
      if(!relation)continue;
      const row:ExecutionInstallment={
        id:String(item.id),contract_id:String(item.contract_id),client_id:relation.clientId,
        amount:Number(item.amount),due_date:item.due_date,status:item.status,paid_at:item.paid_at,
        description:relation.description,
      };
      if(isOutstandingCollectible(row,today)){
        byClient.set(relation.clientId,[...(byClient.get(relation.clientId)||[]),row]);
      }
    }
    const hasFuture=selected.some(selection=>(byClient.get(selection.id)||[]).some(x=>!!x.due_date&&!isOverdueCollectible(x,today)));
    if(hasFuture && form.accelerationConfirmed!==true)
      return NextResponse.json({error:'Confirme o fundamento de vencimento antecipado para as parcelas futuras.'},{status:400});

    // Every non-paid, non-cancelled installment is included, never a client-selected subset.
    const allFiles:Record<string,Uint8Array>={};
    const historyRows:{client_id:string;comarca:string;total_cents:number;installment_count:number}[]=[];
    const used=new Set<string>();
    for(let clientIndex=0;clientIndex<selected.length;clientIndex++){
      const item=selected[clientIndex];
      const client=clients.get(item.id)!;
      const missing=missingExecutionFields(client);
      if(missing.length) return NextResponse.json({error:'Cadastro incompleto: '+client.name+' ('+missing.join(', ')+').'},{status:400});
      const remaining=(byClient.get(item.id)||[]).sort((a,b)=>String(a.due_date).localeCompare(String(b.due_date)));
      const overdueCount=remaining.filter(row=>isOverdueCollectible(row,today)).length;
      if(overdueCount<1) return NextResponse.json({error:client.name+' não possui parcela vencida e não paga.'},{status:400});
      if(remaining.length>250) return NextResponse.json({error:'Há parcelas demais para gerar: '+client.name},{status:400});

      let basename='Execucao - '+safeFilename(client.name);
      const root=basename.toLowerCase();
      if(used.has(root))basename+=' - '+item.id.slice(0,8);
      used.add(root);
      const comarca=item.comarca||extractClientComarca(client.address,client.city,client.state);
      if(!comarca)return NextResponse.json({error:'Cidade/UF não identificada no endereço de '+client.name},{status:400});
      const rendered=await renderExecution({
        client,installments:remaining,comarca,today,additionalFineCents,
        accelerationConfirmed:form.accelerationConfirmed===true,
      });
      const folder=selected.length>40?'Execucoes Judiciais/Pasta '+String(Math.floor(clientIndex/40)+1).padStart(2,'0')+'/':'Execucoes Judiciais/';
      allFiles[folder+basename+'.docx']=rendered.docx;
      allFiles[folder+basename+'.pdf']=rendered.pdf;
      historyRows.push({client_id:client.id,comarca,total_cents:rendered.calculation.totalCents,installment_count:remaining.length});
    }
    const zip=zipSync(allFiles,{level:6});
    // Mark only completed generations, after every document and the ZIP exist.
    // The atomic upsert retains the existing protocol checkbox on regeneration.
    const history=await db.rpc('advos_record_execution_generation',{p_firm:firm,p_rows:historyRows});
    if(history.error || Number(history.data)!==historyRows.length)
      throw Error('Não foi possível registrar as execuções geradas.');
    return new Response(Buffer.from(zip),{
      status:200,
      headers:{
        'Content-Type':'application/zip',
        'Content-Disposition':'attachment; filename="Execucoes-Judiciais.zip"',
        'Cache-Control':'private, no-store',
        'X-Content-Type-Options':'nosniff',
      },
    });
  }catch(err:unknown){
    console.error('Falha ao gerar execuções em lote:', err instanceof Error?err.message:'erro desconhecido');
    return NextResponse.json({error:'Falha ao gerar os arquivos. Revise os dados e tente novamente.'},{status:500});
  }
}


