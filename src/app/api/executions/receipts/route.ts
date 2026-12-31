import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { isExecutionReceiptDate, todayInBrazil, EXECUTION_RECEIPT_MAX_CENTS } from '@/lib/executionShared';
import { readJsonBody } from '@/lib/security';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req:Request) {
  const {profile,session}=await getCurrentProfile();
  try {
    const input=await readJsonBody<{recordId?:unknown;receiptId?:unknown;amountCents?:unknown;date?:unknown}>(req,4096);
    if(typeof input.recordId!=='string'||!uuid.test(input.recordId)||typeof input.receiptId!=='string'||!uuid.test(input.receiptId)
      ||typeof input.amountCents!=='number'||!Number.isSafeInteger(input.amountCents)||input.amountCents<1||input.amountCents>EXECUTION_RECEIPT_MAX_CENTS
      ||typeof input.date!=='string'||!isExecutionReceiptDate(input.date,todayInBrazil()))
      return NextResponse.json({error:'Informe um valor positivo e uma data de recebimento válida.'},{status:400});
    const db=createAdminSupabase();
    const result=await db.rpc('advos_record_execution_receipt',{
      p_firm:profile.law_firm_id,p_record:input.recordId,p_user:session.user.id,
      p_receipt_id:input.receiptId,p_amount:input.amountCents,p_date:input.date,
    });
    if(result.error) {
      if(result.error.code==='P0002')return NextResponse.json({error:'Execução não encontrada. Atualize a página.'},{status:404});
      if(result.error.code==='22023')return NextResponse.json({error:'Dados inválidos ou lançamento já registrado com informações diferentes.'},{status:409});
      throw result.error;
    }
    const receipt=Array.isArray(result.data)?result.data[0]:result.data;
    if(!receipt?.id)throw Error('Receipt not returned');
    return NextResponse.json({ok:true,receipt});
  }catch{
    return NextResponse.json({error:'Não foi possível confirmar o lançamento. Confira os dados e tente novamente.'},{status:500});
  }
}
