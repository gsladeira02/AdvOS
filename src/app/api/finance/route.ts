import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { installmentSchedule, financialStatus,todayBrazil,lateFeeSettings,DEFAULT_LATE_FEES } from '@/lib/financeSchedule';
import { safeInternalPath } from '@/lib/security';
import { PAYMENT_METHOD_OPTIONS } from '@/lib/finance';

export async function POST(req: Request) {
  const { profile } = await getCurrentProfile();
  const admin = createAdminSupabase();
  try {
    const f=await req.formData(), clientId=String(f.get('client_id')||''), description=String(f.get('description')||'').trim(), paymentMethod=String(f.get('payment_method')||'');
    if(!description||description.length>500)throw new Error('Informe uma descrição válida.');
    if(!PAYMENT_METHOD_OPTIONS.some(([v])=>v===paymentMethod))throw new Error('Forma de pagamento inválida.');
    if(clientId){const {data,error}=await admin.from('clients').select('id').eq('law_firm_id',profile.law_firm_id).eq('id',clientId).maybeSingle();if(error||!data)throw new Error('Cliente inválido.');}
    const schedule=installmentSchedule(String(f.get('amount')||''),Number(f.get('installment_count')||1),String(f.get('due_date')||''),String(f.get('schedule_mode')||'monthly'),Number(f.get('interval_days')||30));
    const fees=!f.has('late_interest_monthly_pct')&&!f.has('late_fine_type')&&!f.has('late_fine_value')?DEFAULT_LATE_FEES:lateFeeSettings({late_interest_monthly_pct:f.get('late_interest_monthly_pct'),late_fine_type:f.get('late_fine_type'),late_fine_value:f.get('late_fine_value')});
    const today=todayBrazil(),requested=String(f.get('status')||'pendente');
    if(requested==='atrasado'&&schedule.some(p=>p.due_date>=today))throw new Error('Não é permitido marcar vencimentos futuros ou de hoje como em atraso.');
    const {data:contract,error}=await admin.from('financial_contracts').insert({law_firm_id:profile.law_firm_id,client_id:clientId||null,description,total_amount:Number(f.get('amount')),status:'ativo'}).select('id').single();
    if(error||!contract)throw new Error('Não foi possível criar o contrato financeiro.');
    const {error:insertError}=await admin.from('financial_installments').insert(schedule.map(p=>{
      const status=financialStatus(requested==='pago'?'pago':'pendente',p.due_date,undefined,today);
      return {law_firm_id:profile.law_firm_id,contract_id:contract.id,amount:p.amount,due_date:p.due_date,status,...fees,paid_at:status==='pago'?today:null,payment_method:paymentMethod||null,raw_payload:{parcela:p.number+'/'+p.count}};
    }));
    if(insertError){await admin.from('financial_contracts').delete().eq('law_firm_id',profile.law_firm_id).eq('id',contract.id);throw new Error('Não foi possível cadastrar as parcelas.');}
    return NextResponse.redirect(new URL(safeInternalPath(String(f.get('redirect_to')||''),'/app/financeiro'),req.url),303);
  }catch(error:any){return NextResponse.json({error:error?.message||'Não foi possível cadastrar a cobrança.'},{status:400});}
}
