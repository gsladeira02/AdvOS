import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { readJsonBody, SecurityError, publicErrorMessage, enforceRateLimit } from '@/lib/security';
import { recordSecurityEvent } from '@/lib/audit';

export const dynamic='force-dynamic';
export const fetchCache='force-no-store';
const table='whatsapp_personal_preferences';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const allowed: Record<string, string[]>={conversation:['favorite','pinned','archived','muted','draft'],contact:['favorite','draft'],message:['favorite','pinned']};

export async function GET(req:Request){
  try{
    const {session,profile}=await getCurrentProfile(),admin=createAdminSupabase();
    const url=new URL(req.url),thread=url.searchParams.get('thread')||'';
    const scoped=()=>admin.from(table).select('target_kind,target_id,preference,value').eq('law_firm_id',profile.law_firm_id).eq('auth_user_id',session.user.id);
    if(thread){
      const contact=thread.startsWith('client:'),id=contact?thread.slice(7):thread;
      if(!uuid.test(id))throw new SecurityError('Conversa inválida.');
      const {data:target,error:targetError}=await admin.from(contact?'clients':'whatsapp_conversations').select('id').eq('law_firm_id',profile.law_firm_id).eq('id',id).maybeSingle();
      if(targetError||!target)throw new SecurityError('Conversa não encontrada.',404);
      const {data:draft,error:draftError}=await scoped().eq('target_kind',contact?'contact':'conversation').eq('target_id',id).eq('preference','draft').maybeSingle();
      if(draftError)throw draftError;
      const {data:flags,error:flagsError}=contact?{data:[],error:null}:await scoped().eq('target_kind','message').eq('conversation_id',id);
      if(flagsError)throw flagsError;
      let savedMessages:any[]=[];
      const ids=Array.from(new Set((flags||[]).filter(row=>row.value==='true').map(row=>row.target_id)));
      for(let offset=0;offset<ids.length;offset+=80){
        const batch=ids.slice(offset,offset+80);
        const {data:messages,error:msgError}=await admin.from('whatsapp_messages').select('*').eq('law_firm_id',profile.law_firm_id).eq('conversation_id',id).is('deleted_at',null).in('id',batch);
        const {data:hidden,error:hideError}=await admin.from('whatsapp_message_user_hides').select('message_id').eq('law_firm_id',profile.law_firm_id).eq('auth_user_id',session.user.id).in('message_id',batch);
        if(msgError||hideError)throw msgError||hideError;
        const excluded=new Set((hidden||[]).map(row=>row.message_id));
        savedMessages.push(...(messages||[]).filter(row=>!excluded.has(row.id)));
      }
      return NextResponse.json({ok:true,draft:draft?.value||'',flags:flags||[],savedMessages},{headers:{'Cache-Control':'no-store'}});
    }
    const {data,error}=await scoped().in('target_kind',['conversation','contact']).neq('preference','draft').eq('value','true');
    if(error)throw error;
    return NextResponse.json({ok:true,flags:data||[]},{headers:{'Cache-Control':'no-store'}});
  }catch(error:any){return NextResponse.json({ok:false,error:publicErrorMessage(error,'Não foi possível carregar preferências.')},{status:error instanceof SecurityError?error.status:400});}
}
export async function POST(req:Request){
  try{
    const {session,profile}=await getCurrentProfile(),admin=createAdminSupabase();
    await enforceRateLimit(admin,`user:${session.user.id}:whatsapp-preferences`,120,60);
    const body=await readJsonBody(req,65536);
    const kind=String(body.kind||''),id=String(body.id||''),preference=String(body.preference||'');
    if(!uuid.test(id)||!allowed[kind]?.includes(preference))throw new SecurityError('Preferência inválida.');
    if(preference==='draft'?(typeof body.value!=='string'||body.value.length>16000):typeof body.value!=='boolean')throw new SecurityError('Valor inválido.');
    const resource=kind==='message'?'whatsapp_messages':kind==='contact'?'clients':'whatsapp_conversations';
    let query=admin.from(resource).select(kind==='message'?'id,conversation_id':'id').eq('law_firm_id',profile.law_firm_id).eq('id',id);
    if(kind==='message')query=query.is('deleted_at',null);
    const {data:target,error:targetError}=await query.maybeSingle();
    if(targetError||!target)throw new SecurityError('Registro não encontrado.',404);
    if(kind==='message'){
      const {data:hidden,error}=await admin.from('whatsapp_message_user_hides').select('message_id').eq('law_firm_id',profile.law_firm_id).eq('auth_user_id',session.user.id).eq('message_id',id).maybeSingle();
      if(error||hidden)throw new SecurityError('Mensagem indisponível.',404);
    }
    const row={law_firm_id:profile.law_firm_id,auth_user_id:session.user.id,target_kind:kind,target_id:id,conversation_id:kind==='message'?(target as any).conversation_id:kind==='conversation'?id:null,preference,value:String(body.value),updated_at:new Date().toISOString()};
    const {error}=await admin.from(table).upsert(row,{onConflict:'law_firm_id,auth_user_id,target_kind,target_id,preference'});
    if(error)throw error;
    if(preference!=='draft')await recordSecurityEvent({lawFirmId:profile.law_firm_id,authUserId:session.user.id,eventType:'whatsapp.personal_preference',entity:`whatsapp_${kind}`,entityId:id,req,metadata:{preference,enabled:body.value}});
    return NextResponse.json({ok:true},{headers:{'Cache-Control':'no-store'}});
  }catch(error:any){return NextResponse.json({ok:false,error:publicErrorMessage(error,'Não foi possível salvar preferência.')},{status:error instanceof SecurityError?error.status:400});}
}
