import 'server-only';
import {createHash} from 'node:crypto';
import {createAdminSupabase} from '@/lib/supabase/admin';
import {SecurityError} from '@/lib/security';
import {UUID} from '@/lib/whatsappScheduling';
type DB=ReturnType<typeof createAdminSupabase>;
export type RequestReservation={admin:DB;firm:string;user:string;id:string};
export class SendRequestConflict extends SecurityError{
  readonly retryAllowed:boolean;
  constructor(message:string,retryAllowed=false){super(message,409);this.retryAllowed=retryAllowed;}
}
export async function reserveWhatsappRequest(admin:DB,firm:string,user:string,id:string,input:unknown){
  if(!id)return {reservation:null,replay:null};
  if(!UUID.test(id))throw new SecurityError('Identificador inválido.',400);
  const fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const {error}=await admin.from('whatsapp_send_requests').insert({law_firm_id:firm,auth_user_id:user,request_id:id,fingerprint});
  if(error?.code==='23505'){
    const {data:row,error:readError}=await admin.from('whatsapp_send_requests').select('*').eq('law_firm_id',firm).eq('auth_user_id',user).eq('request_id',id).maybeSingle();
    if(readError||!row||row.fingerprint!==fingerprint)throw new SendRequestConflict('Identificador já utilizado para outro envio.');
    if(row.state==='accepted'){
      const {data:message,error:messageError}=await admin.from('whatsapp_messages').select('*').eq('law_firm_id',firm).eq('id',row.message_id).maybeSingle();
      if(messageError||!message)throw new SendRequestConflict('Envio registrado. Confira o histórico antes de reenviar.');
      return {reservation:null,replay:{ok:true,replayed:true,externalId:row.external_id,conversationId:row.conversation_id,message,type:message.message_type,payload:{messages:[{id:row.external_id,message_status:row.held?'held_for_quality_assessment':'accepted'}]}}};
    }
    throw new SendRequestConflict(row.state==='rejected'?'Envio anterior rejeitado. Revise e tente novamente.':'Envio em processamento ou não confirmado. Confira o histórico do destinatário antes de reenviar.',row.state==='rejected');
  }
  if(error)throw error;
  return {reservation:{admin,firm,user,id},replay:null};
}
export async function finishWhatsappRequest(reservation:RequestReservation|null,state:'accepted'|'rejected'|'uncertain',result?:any){
  if(!reservation)return;
  try{
    const patch=state==='accepted'?{state,external_id:result?.externalId,message_id:result?.message?.id,conversation_id:result?.conversationId,held:result?.payload?.messages?.[0]?.message_status==='held_for_quality_assessment',updated_at:new Date().toISOString()}:{state,updated_at:new Date().toISOString()};
    const {error}=await reservation.admin.from('whatsapp_send_requests').update(patch).eq('law_firm_id',reservation.firm).eq('auth_user_id',reservation.user).eq('request_id',reservation.id).eq('state','dispatching');
    if(error)console.error('WhatsApp send reservation update failed',error.code);
  }catch{ /* The original reservation remains and prevents a blind retry. */ }
}
