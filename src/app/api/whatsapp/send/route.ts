import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { sendWhatsAppTemplate, sendWhatsAppText, MetaSendRejectedError } from '@/lib/whatsappApi';
import { readJsonBody, SecurityError, enforceRateLimit, publicErrorMessage } from '@/lib/security';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createHash } from 'node:crypto';
import { resolveFinanceBatchCharge } from '@/lib/financeBatchServer';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

function str(value: any) { return String(value || '').trim(); }
function arrayOfStrings(value: any) { return Array.isArray(value)?value.map((item)=>String(item??'').trim()):[]; }
function isCustomerCareWindowError(message: string) {
  const normalized = String(message || '').toLowerCase();
  return normalized.includes('24h') || normalized.includes('24 hours') || normalized.includes('24 horas') || normalized.includes('customer last replied') || normalized.includes('janela de atendimento');
}

export async function POST(req: Request) {
  let ledger: {admin:ReturnType<typeof createAdminSupabase>;firm:string;user:string;id:string}|null=null;
  let dispatched=false;
  try {
    const {session,profile}=await getCurrentProfile();
    const admin=createAdminSupabase();
    await enforceRateLimit(admin,`user:${session.user.id}:whatsapp-send`,90,60);
    let body=await readJsonBody(req,131072);
    if(body.finance_charge){
      if(!body.requestId)throw new SecurityError('Identificador de envio obrigatório.',400);
      const verified=await resolveFinanceBatchCharge(admin,profile,body.finance_charge);
      // Ignore all client-supplied recipients and message fields in bulk operations.
      body={requestId:body.requestId,phone:verified.phone,client_id:verified.clientId,message:verified.message,mode:'template',template_name:verified.templateName,template_language:verified.templateLanguage,template_parameters:verified.templateParameters};
    }
    const phone=str(body.phone||body.to),message=str(body.message),replyToId=str(body.replyToId)||null,clientId=str(body.client_id||body.clientId)||null;
    const templateName=str(body.template_name||body.templateName||body.meta_template_name||body.metaTemplateName);
    const templateLanguage=str(body.template_language||body.templateLanguage||body.meta_template_language||body.metaTemplateLanguage)||'pt_BR';
    const templateParameters=arrayOfStrings(body.template_parameters||body.templateParameters||body.parameters);
    const forceTemplate=Boolean(body.force_template||body.forceTemplate||body.mode==='template');
    if(replyToId&&(forceTemplate||(templateName&&!message)))throw new SecurityError('Respostas citadas estão disponíveis para mensagens de texto na janela de atendimento.',400);
    const requestId=str(body.requestId);
    if(requestId){
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId))throw new SecurityError('Identificador de envio inválido.',400);
      const fingerprint=createHash('sha256').update(JSON.stringify([phone,clientId,message,replyToId,templateName,templateLanguage,templateParameters,forceTemplate])).digest('hex');
      const {error}=await admin.from('whatsapp_send_requests').insert({law_firm_id:profile.law_firm_id,auth_user_id:session.user.id,request_id:requestId,fingerprint});
      if(error?.code==='23505'){
        const {data:existing,error:readError}=await admin.from('whatsapp_send_requests').select('*').eq('law_firm_id',profile.law_firm_id).eq('auth_user_id',session.user.id).eq('request_id',requestId).maybeSingle();
        if(readError||!existing||existing.fingerprint!==fingerprint)throw new SecurityError('Identificador já utilizado para outro envio.',409);
        if(existing.state==='accepted'){
          const {data:saved,error:messageError}=await admin.from('whatsapp_messages').select('*').eq('law_firm_id',profile.law_firm_id).eq('id',existing.message_id).maybeSingle();
          if(messageError||!saved)throw new SecurityError('Envio registrado. Confira o histórico antes de reenviar.',409);
          return NextResponse.json({ok:true,replayed:true,sent_as:existing.sent_as,externalId:existing.external_id,conversationId:existing.conversation_id,message:saved,payload:{messages:[{id:existing.external_id,message_status:existing.held?'held_for_quality_assessment':'accepted'}]}});
        }
        return NextResponse.json({ok:false,retryAllowed:existing.state==='rejected',error:existing.state==='rejected'?'Envio anterior rejeitado. Revise e tente novamente.':'Envio em processamento ou não confirmado. Confira o histórico antes de reenviar.'},{status:409});
      }
      if(error)throw error;
      ledger={admin,firm:profile.law_firm_id,user:session.user.id,id:requestId};
    }
    const dispatch={beforeDispatch:()=>{dispatched=true;},signal:AbortSignal.timeout(25000)};
    const common={lawFirmId:profile.law_firm_id,to:phone,clientId,sentBy:session.user.id,dispatch};
    const sendTemplate=()=>sendWhatsAppTemplate({...common,templateName,language:templateLanguage,parameters:templateParameters,validateApproved:true,renderedBody:message});
    let result:any,sent_as='text',fallback_from_text=false;
    if(forceTemplate||(templateName&&!message)){result=await sendTemplate();sent_as='template';}
    else{
      try{result=await sendWhatsAppText({...common,message,replyToId});}
      catch(error:any){
        // Never fall back following a timeout/ambiguous result: it may have been delivered.
        if(!replyToId&&templateName&&isCustomerCareWindowError(error?.message)&&(!dispatched||error instanceof MetaSendRejectedError)){
          dispatched=false;result=await sendTemplate();sent_as='template';fallback_from_text=true;
        }else throw error;
      }
    }
    if(ledger){
      const {error}=await ledger.admin.from('whatsapp_send_requests').update({state:'accepted',external_id:result.externalId,message_id:result.message?.id,conversation_id:result.conversationId,sent_as,held:result.payload?.messages?.[0]?.message_status==='held_for_quality_assessment',updated_at:new Date().toISOString()}).eq('law_firm_id',ledger.firm).eq('auth_user_id',ledger.user).eq('request_id',ledger.id).eq('state','dispatching');
      if(error)console.error('WhatsApp request ledger confirmation failed',error.code);
    }
    return NextResponse.json({ok:true,sent_as,...(fallback_from_text?{fallback_from_text:true}:{}),...result});
  }catch(error:any){
    const retryAllowed=!dispatched||error instanceof MetaSendRejectedError;
    if(ledger){
      try{await ledger.admin.from('whatsapp_send_requests').update({state:retryAllowed?'rejected':'uncertain',updated_at:new Date().toISOString()}).eq('law_firm_id',ledger.firm).eq('auth_user_id',ledger.user).eq('request_id',ledger.id).eq('state','dispatching');}
      catch{ /* reservation still prevents an unsafe retry */ }
    }
    const status=error instanceof SecurityError?error.status:400;
    console.error('Erro no envio WhatsApp:',error);
    return NextResponse.json({ok:false,retryAllowed,error:retryAllowed?publicErrorMessage(error,'Erro ao enviar WhatsApp.'):'Não foi possível confirmar o envio. Confira o histórico antes de reenviar.'},{status});
  }
}
