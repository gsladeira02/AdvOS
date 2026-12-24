import {templateAvailable} from '@/lib/metaTemplateAvailability';
import { NextResponse } from 'next/server';
import { getCurrentProfile,isAdminRole } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { readJsonBody,SecurityError,publicErrorMessage,enforceRateLimit } from '@/lib/security';
import { recordSecurityEvent } from '@/lib/audit';
import { validateTemplateParameters } from '@/lib/metaTemplateValidation';
import { UUID,parseScheduleDate,validateScheduledText,schedulerConfigured,heartbeatIsFresh } from '@/lib/whatsappScheduling';
import { normalizeBrazilPhone } from '@/lib/whatsapp';
export const dynamic='force-dynamic';
const table='whatsapp_scheduled_messages';
function fail(error:any){return NextResponse.json({ok:false,error:publicErrorMessage(error,'Não foi possível gerenciar o agendamento.')},{status:error instanceof SecurityError?error.status:400});}
async function loadThread(admin:ReturnType<typeof createAdminSupabase>,firm:string,id:string){
  if(!UUID.test(id))throw new SecurityError('Conversa inválida.');
  const {data,error}=await admin.from('whatsapp_conversations').select('id,phone,client_id,closed_at').eq('law_firm_id',firm).eq('id',id).maybeSingle();
  if(error||!data)throw new SecurityError('Conversa não encontrada.',404);
  return data;
}
async function ready(admin:ReturnType<typeof createAdminSupabase>){
  if(!schedulerConfigured())return false;
  const {data,error}=await admin.from('whatsapp_scheduler_heartbeat').select('last_seen_at').eq('id',true).maybeSingle();
  return !error&&heartbeatIsFresh(data?.last_seen_at);
}
export async function GET(req:Request){
  try{
    const {session,profile}=await getCurrentProfile(),admin=createAdminSupabase();
    const conversation=await loadThread(admin,profile.law_firm_id,new URL(req.url).searchParams.get('conversationId')||'');
    const {data,error}=await admin.from(table).select('id,created_by,scheduled_for,mode,body,template_name,template_language,template_parameters,state,error_message,external_id').eq('law_firm_id',profile.law_firm_id).eq('conversation_id',conversation.id).order('scheduled_for',{ascending:false}).limit(100);
    if(error)throw error;
    return NextResponse.json({ok:true,ready:await ready(admin),jobs:(data||[]).map(row=>({...row,editable:row.state==='queued'&&(row.created_by===session.user.id||isAdminRole(profile.role))}))},{headers:{'Cache-Control':'no-store'}});
  }catch(error){return fail(error);}
}
export async function POST(req:Request){
  try{
    const {session,profile}=await getCurrentProfile(),admin=createAdminSupabase(),firm=profile.law_firm_id;
    await enforceRateLimit(admin,`user:${session.user.id}:wa-schedule`,60,60);
    const input=await readJsonBody(req,65536),action=String(input.action||''),id=String(input.id||'');
    const conversation=await loadThread(admin,firm,String(input.conversationId||''));
    if(!['create','edit','cancel'].includes(action))throw new SecurityError('Ação inválida.');
    let current:any=null;
    if(action!=='create'){
      if(!UUID.test(id))throw new SecurityError('Agendamento inválido.');
      const result=await admin.from(table).select('id,created_by,state').eq('law_firm_id',firm).eq('conversation_id',conversation.id).eq('id',id).maybeSingle();
      current=result.data;
      if(result.error||!current)throw new SecurityError('Agendamento não encontrado.',404);
      if(current.created_by!==session.user.id&&!isAdminRole(profile.role))throw new SecurityError('Somente o responsável ou administrador pode alterar.',403);
      if(current.state!=='queued')throw new SecurityError('O envio já foi processado e não pode ser alterado.',409);
    }
    let saved:any;
    if(action==='cancel'){
      const {data,error}=await admin.from(table).update({state:'cancelled',updated_at:new Date().toISOString()}).eq('law_firm_id',firm).eq('conversation_id',conversation.id).eq('id',id).eq('state','queued').select('id').maybeSingle();
      if(error)throw error;if(!data)throw new SecurityError('O envio já começou.',409);saved=data;
    }else{
      if(conversation.closed_at)throw new SecurityError('Reabra a conversa antes de agendar.');
      if(!await ready(admin))throw new SecurityError('Agendador indisponível; nenhuma mensagem foi agendada.',503);
      if(input.optIn!==true)throw new SecurityError('Confirme que o contato autorizou receber mensagens.');
      const scheduled_for=parseScheduleDate(input.scheduledFor);
      const mode=String(input.mode||'');
      let body='',template_name:string|null=null,template_language:string|null=null,template_parameters:string[]=[];
      if(mode==='text'){body=validateScheduledText(input.body);}
      else if(mode==='template'){
        const {data:template,error}=await admin.from('message_templates').select('body,meta_template_name,meta_template_language,meta_sync_status,meta_sync_ready').eq('law_firm_id',firm).eq('id',String(input.templateId||'')).eq('active',true).maybeSingle();
        if(error||!template?.meta_template_name||!templateAvailable(template))throw new SecurityError('Selecione um modelo oficial sincronizado.');
        template_name=template.meta_template_name;template_language=template.meta_template_language||'pt_BR';
        if(!Array.isArray(input.parameters)||input.parameters.length>100||input.parameters.some((value:any)=>typeof value!=='string'||value.length>1024))throw new SecurityError('Variáveis inválidas.');
        template_parameters=input.parameters.map((value:string)=>value.trim());
        const keys=validateTemplateParameters(template.body,template_parameters);
        body=validateScheduledText(template.body.replace(/{{\s*([a-zA-Z0-9_]+)\s*}}/g,(_match:string,key:string)=>template_parameters[keys.indexOf(key)]||''));
      }else throw new SecurityError('Tipo de mensagem inválido.');
      const recipient_phone=normalizeBrazilPhone(conversation.phone);
      if(!recipient_phone)throw new SecurityError('Telefone inválido.');
      const patch={scheduled_for,mode,body,template_name,template_language,template_parameters,recipient_phone,client_id:conversation.client_id||null,updated_at:new Date().toISOString()};
      if(action==='create'){
        const request_id=String(input.requestId||'');if(!UUID.test(request_id))throw new SecurityError('Identificador inválido.');
        const {data,error}=await admin.from(table).insert({...patch,law_firm_id:firm,conversation_id:conversation.id,created_by:session.user.id,request_id}).select('id').single();
        if(error?.code==='23505')throw new SecurityError('Este agendamento já foi registrado. Atualize a lista.',409);
        if(error)throw error;saved=data;
      }else{
        const {data,error}=await admin.from(table).update(patch).eq('law_firm_id',firm).eq('conversation_id',conversation.id).eq('id',id).eq('state','queued').select('id').maybeSingle();
        if(error)throw error;if(!data)throw new SecurityError('O envio já começou.',409);saved=data;
      }
    }
    await recordSecurityEvent({lawFirmId:firm,authUserId:session.user.id,eventType:'whatsapp.schedule.'+action,entity:'whatsapp_scheduled_message',entityId:saved.id,req,metadata:{conversation_id:conversation.id}});
    return NextResponse.json({ok:true,id:saved.id});
  }catch(error){return fail(error);}
}
