import {templateAvailable} from '@/lib/metaTemplateAvailability';
import { NextResponse,after } from 'next/server';
import { createHmac,timingSafeEqual } from 'node:crypto';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { sendWhatsAppText,sendWhatsAppTemplate,MetaSendRejectedError } from '@/lib/whatsappApi';
import { normalizeBrazilPhone } from '@/lib/whatsapp';
import { inCustomerCareWindow,schedulerConfigured } from '@/lib/whatsappScheduling';
import { syncMetaTemplates } from '@/lib/metaTemplateSync';
import { recordSecurityEvent } from '@/lib/audit';
export const dynamic='force-dynamic';
export const maxDuration=60;
const table='whatsapp_scheduled_messages';
function authorized(req:Request){
  if(!schedulerConfigured())return false;
  const ts=req.headers.get('x-advos-timestamp')||'',signature=req.headers.get('x-advos-signature')||'';
  if(!/^\d{10}$/.test(ts)||!/^[a-f0-9]{64}$/.test(signature)||signature.length!==64||Math.abs(Date.now()-Number(ts)*1000)>90000)return false;
  const expected=Buffer.from(createHmac('sha256',process.env.WHATSAPP_SCHEDULER_SECRET||'').update('advos-whatsapp-schedule:'+ts).digest('hex'),'hex');
  const actual=Buffer.from(signature,'hex');
  return expected.length===actual.length&&timingSafeEqual(expected,actual);
}
export async function POST(req:Request){
  if(!authorized(req))return NextResponse.json({ok:false},{status:401});
  const admin=createAdminSupabase();
  // Existing signed production scheduler also keeps the Meta catalog current.
  after(async()=>{try{
    const {data,error}=await admin.from('integration_settings').select('law_firm_id').eq('provider','whatsapp').eq('enabled',true);
    if(!error)for(const row of data||[])await syncMetaTemplates(row.law_firm_id).catch(()=>console.warn('Meta template catalog sync failed'));
  }catch{}});
  try{
    const {error:heartbeatError}=await admin.from('whatsapp_scheduler_heartbeat').upsert({id:true,last_seen_at:new Date().toISOString()});
    if(heartbeatError)throw heartbeatError;
    const {error:staleError}=await admin.from(table).update({state:'uncertain',error_message:'O processamento foi interrompido. Confira o histórico antes de reenviar.',updated_at:new Date().toISOString()}).eq('state','dispatching').lt('claimed_at',new Date(Date.now()-10*60000).toISOString());
    if(staleError)throw staleError;
    const {data:jobs,error}=await admin.rpc('whatsapp_claim_scheduled');
    if(error)throw error;
    const job=jobs?.[0];if(!job)return NextResponse.json({ok:true,processed:0});
    let dispatched=false;
    let outcome='failed',detail:string|null=null,externalId:string|null=null;
    try{
      const [staff,thread]=await Promise.all([
        admin.from('profiles').select('id').eq('law_firm_id',job.law_firm_id).eq('auth_user_id',job.created_by).eq('status','ativo').maybeSingle(),
        admin.from('whatsapp_conversations').select('id,phone,client_id,closed_at').eq('law_firm_id',job.law_firm_id).eq('id',job.conversation_id).maybeSingle()
      ]);
      if(staff.error||!staff.data)throw new Error('Responsável não possui mais acesso ativo.');
      if(thread.error||!thread.data||thread.data.closed_at||normalizeBrazilPhone(thread.data.phone)!==job.recipient_phone||String(thread.data.client_id||'')!==String(job.client_id||''))throw new Error('Conversa encerrada ou destinatário alterado após o agendamento.');
      const dispatch={callbackData:'advos-schedule:'+job.id,beforeDispatch:()=>{dispatched=true;},signal:AbortSignal.timeout(25000)};
      const common={lawFirmId:job.law_firm_id,to:job.recipient_phone,clientId:job.client_id,sentBy:job.created_by,dispatch};
      if(job.mode==='text'){
        const {data:inbound,error:inboundError}=await admin.from('whatsapp_messages').select('raw_payload').eq('law_firm_id',job.law_firm_id).eq('conversation_id',job.conversation_id).eq('direction','inbound').not('external_id','is',null).gte('created_at',new Date(Date.now()-24*3600000).toISOString()).order('created_at',{ascending:false}).limit(20);
        if(inboundError)throw inboundError;
        if(!(inbound||[]).some(row=>inCustomerCareWindow(row.raw_payload?.timestamp)))throw new Error('Janela de 24 horas encerrada. Agende um modelo oficial aprovado.');
        const result=await sendWhatsAppText({...common,message:job.body});externalId=result.externalId;
      }else if(job.mode==='template'){
        const {data:template,error:templateError}=await admin.from('message_templates').select('id,meta_template_name,meta_sync_status,meta_sync_ready').eq('law_firm_id',job.law_firm_id).eq('meta_template_name',job.template_name).eq('meta_template_language',job.template_language).eq('active',true).limit(1).maybeSingle();
        if(templateError||!template||!templateAvailable(template))throw new Error('O modelo não está mais ativo.');
        const result=await sendWhatsAppTemplate({...common,templateName:job.template_name,language:job.template_language,parameters:job.template_parameters,renderedBody:job.body,validateApproved:true});externalId=result.externalId;
      }else throw new Error('Tipo de agendamento inválido.');
      if(!externalId)throw new Error('Sem identificador confirmado pela Meta.');
      outcome='accepted';
    }catch(error:any){
      outcome=dispatched&&!(error instanceof MetaSendRejectedError)?'uncertain':'failed';
      detail=outcome==='uncertain'?'Não foi possível determinar se a Meta aceitou o envio. Confira o histórico antes de reenviar.':String(error instanceof Error?error.message:'Falha ao processar agendamento.').slice(0,500);
    }
    const {error:saveError}=await admin.from(table).update({state:outcome,error_message:detail,external_id:externalId,updated_at:new Date().toISOString()}).eq('id',job.id).eq('law_firm_id',job.law_firm_id).eq('state','dispatching');
    if(saveError)throw saveError;
    await recordSecurityEvent({lawFirmId:job.law_firm_id,authUserId:job.created_by,eventType:'whatsapp.schedule.'+outcome,entity:'whatsapp_scheduled_message',entityId:job.id,metadata:{conversation_id:job.conversation_id,external_id:externalId},severity:outcome==='uncertain'?'warning':'info'});
    return NextResponse.json({ok:true,processed:1});
  }catch(error){console.error('WhatsApp scheduler processing failed',error);return NextResponse.json({ok:false},{status:500});}
}
