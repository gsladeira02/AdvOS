import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { extractClientComarca } from '@/lib/executionShared';
import { readJsonBody } from '@/lib/security';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Manually register clients whose documents were generated before history existed.
export async function POST(req:Request) {
  const {profile}=await getCurrentProfile();
  try {
    const input=await readJsonBody<{clientIds?:unknown}>(req,65536);
    if(!Array.isArray(input.clientIds) || input.clientIds.length<1 || input.clientIds.length>200
      || input.clientIds.some(id=>typeof id!=='string'||!uuid.test(id)))
      return NextResponse.json({error:'Selecione de 1 a 200 clientes válidos.'},{status:400});
    const ids=Array.from(new Set(input.clientIds as string[]));
    const db=createAdminSupabase(),firm=profile.law_firm_id;
    const {data:clients,error}=await db.from('clients').select('id,name,address,city,state').eq('law_firm_id',firm).in('id',ids);
    if(error || (clients||[]).length!==ids.length) return NextResponse.json({error:'Não foi possível localizar todos os clientes.'},{status:400});
    const result=await db.from('execution_records').upsert((clients||[]).map(client=>({
      law_firm_id:firm,client_id:client.id,client_name:client.name,
      comarca:extractClientComarca(client.address,client.city,client.state),
    })),{onConflict:'law_firm_id,client_id',ignoreDuplicates:true}).select('id');
    if(result.error) throw result.error;
    return NextResponse.json({ok:true,registered:(result.data||[]).length});
  } catch {
    return NextResponse.json({error:'Não foi possível registrar as execuções anteriores.'},{status:500});
  }
}

// Checkbox status is independent of generation and remains unchanged on reprints.
export async function PATCH(req:Request) {
  const {profile}=await getCurrentProfile();
  try {
    const input=await readJsonBody<{id?:unknown;protocolled?:unknown}>(req,4096);
    if(typeof input.id!=='string'||!uuid.test(input.id)||typeof input.protocolled!=='boolean')
      return NextResponse.json({error:'Registro ou status inválido.'},{status:400});
    const db=createAdminSupabase(),firm=profile.law_firm_id;
    const current=await db.from('execution_records').select('id,protocolled_at').eq('id',input.id).eq('law_firm_id',firm).maybeSingle();
    if(current.error)throw current.error;
    if(!current.data)return NextResponse.json({error:'Execução não encontrada.'},{status:404});
    const timestamp=input.protocolled?(current.data.protocolled_at||new Date().toISOString()):null;
    const result=await db.from('execution_records').update({protocolled_at:timestamp,updated_at:new Date().toISOString()})
      .eq('id',input.id).eq('law_firm_id',firm).select('id,protocolled_at').maybeSingle();
    if(result.error||!result.data)throw result.error||new Error('Missing record');
    return NextResponse.json({ok:true,protocolled_at:result.data.protocolled_at});
  } catch {
    return NextResponse.json({error:'Não foi possível salvar a situação do protocolo.'},{status:500});
  }
}
