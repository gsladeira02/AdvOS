import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { readJsonBody,SecurityError,publicErrorMessage,enforceRateLimit } from '@/lib/security';
import { recordSecurityEvent } from '@/lib/audit';
import { UUID } from '@/lib/whatsappScheduling';
export const dynamic='force-dynamic';
type DB=ReturnType<typeof createAdminSupabase>;
const kinds=['installment','financial_contract','generated_contract','case'];
const table='whatsapp_message_links';
function fail(error:unknown){return NextResponse.json({ok:false,error:publicErrorMessage(error,'Não foi possível acessar os dados da conversa.')},{status:error instanceof SecurityError?error.status:400});}
async function thread(admin:DB,firm:string,id:string){
  if(!UUID.test(id))throw new SecurityError('Conversa inválida.');
  const {data,error}=await admin.from('whatsapp_conversations').select('id,client_id,phone,lead_name').eq('law_firm_id',firm).eq('id',id).maybeSingle();
  if(error||!data)throw new SecurityError('Conversa não encontrada.',404);
  return data;
}
async function message(admin:DB,firm:string,user:string,conversation:string,id:string){
  if(!UUID.test(id))throw new SecurityError('Mensagem inválida.');
  const [m,h]=await Promise.all([
    admin.from('whatsapp_messages').select('id,client_id').eq('law_firm_id',firm).eq('conversation_id',conversation).eq('id',id).is('deleted_at',null).maybeSingle(),
    admin.from('whatsapp_message_user_hides').select('message_id').eq('law_firm_id',firm).eq('auth_user_id',user).eq('message_id',id).maybeSingle()
  ]);
  if(m.error||h.error||!m.data||h.data)throw new SecurityError('Mensagem indisponível.',404);
  return m.data;
}
async function assertTarget(admin:DB,firm:string,client:string|null,kind:string,id:string):Promise<void>{
  if(!client||!kinds.includes(kind)||!UUID.test(id))throw new SecurityError('Vínculo inválido.');
  if(kind==='installment'){
    const {data,error}=await admin.from('financial_installments').select('id,contract_id').eq('law_firm_id',firm).eq('id',id).maybeSingle();
    if(error||!data?.contract_id)throw new SecurityError('Cobrança não encontrada.',404);
    return assertTarget(admin,firm,client,'financial_contract',data.contract_id);
  }
  const targetTable=kind==='case'?'cases':kind==='generated_contract'?'generated_contracts':'financial_contracts';
  const {data,error}=await admin.from(targetTable).select('id').eq('law_firm_id',firm).eq('client_id',client).eq('id',id).maybeSingle();
  if(error||!data)throw new SecurityError('Registro não pertence ao cliente desta conversa.',404);
}
async function listRecords(admin:DB,firm:string,client:string){
  const [contact,contracts,generated,cases,charges]=await Promise.all([
    admin.from('clients').select('id,name,doc,phone,whatsapp,email,address').eq('law_firm_id',firm).eq('id',client).maybeSingle(),
    admin.from('financial_contracts').select('id,description,total_amount,status').eq('law_firm_id',firm).eq('client_id',client).order('created_at',{ascending:false}).limit(100),
    admin.from('generated_contracts').select('id,document_type,contract_date,total_amount').eq('law_firm_id',firm).eq('client_id',client).order('created_at',{ascending:false}).limit(100),
    admin.from('cases').select('id,case_number,action_type,phase,status').eq('law_firm_id',firm).eq('client_id',client).order('created_at',{ascending:false}).limit(100),
    admin.from('financial_installments').select('id,amount,due_date,status,financial_contracts!inner(id,description,client_id,law_firm_id)').eq('law_firm_id',firm).eq('financial_contracts.law_firm_id',firm).eq('financial_contracts.client_id',client).order('due_date',{ascending:false}).limit(100)
  ]);
  for(const result of [contact,contracts,generated,cases,charges])if(result.error)throw result.error;
  if(!contact.data)throw new SecurityError('Cliente não encontrado.',404);
  return {client:contact.data,contracts:contracts.data||[],generated:generated.data||[],cases:cases.data||[],charges:charges.data||[]};
}
export async function GET(req:Request){
  try{
    const {session,profile}=await getCurrentProfile(),admin=createAdminSupabase(),firm=profile.law_firm_id;
    const url=new URL(req.url),id=url.searchParams.get('conversationId')||'',messageId=url.searchParams.get('messageId')||'';
    const conversation=await thread(admin,firm,id);
    let records:any={client:null,contracts:[],generated:[],cases:[],charges:[]};
    if(conversation.client_id)records=await listRecords(admin,firm,conversation.client_id);
    const {data:reminders,error:reminderError}=await admin.from('tasks').select('id,title,description,due_date,status,responsible').eq('law_firm_id',firm).eq('source','whatsapp').eq('related_entity','whatsapp_conversation').eq('related_entity_id',id).order('due_date',{ascending:true}).limit(100);
    if(reminderError)throw reminderError;
    let links:any[]=[];
    if(messageId){
      const original=await message(admin,firm,session.user.id,id,messageId);
      if(original.client_id&&original.client_id!==conversation.client_id)throw new SecurityError('O cliente da mensagem não corresponde ao cadastro atual.',409);
      const {data,error}=await admin.from(table).select('id,target_kind,target_id').eq('law_firm_id',firm).eq('conversation_id',id).eq('message_id',messageId);
      if(error)throw error;
      // A target that was removed or reassigned is never disclosed.
      for(const link of data||[]){try{await assertTarget(admin,firm,conversation.client_id,link.target_kind,link.target_id);links.push(link);}catch{}}
    }
    return NextResponse.json({ok:true,...records,reminders:reminders||[],links},{headers:{'Cache-Control':'no-store'}});
  }catch(error){return fail(error);}
}
export async function POST(req:Request){
  try{
    const {session,profile}=await getCurrentProfile(),admin=createAdminSupabase(),firm=profile.law_firm_id;
    await enforceRateLimit(admin,`user:${session.user.id}:wa-client-panel`,60,60);
    const input=await readJsonBody(req,65536),action=String(input.action||''),id=String(input.conversationId||'');
    const conversation=await thread(admin,firm,id);
    if(action==='reminder'){
      const due=String(input.dueDate||''),description=String(input.description||'').trim(),requestId=String(input.requestId||'');
      const validDate=/^\d{4}-\d{2}-\d{2}$/.test(due)&&Number.isFinite(Date.parse(due+'T00:00:00Z'))&&new Date(due+'T00:00:00Z').toISOString().slice(0,10)===due;
      const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      if(!validDate||due<today||description.length>1000||!UUID.test(requestId))throw new SecurityError('Informe uma data válida e uma nota de até 1.000 caracteres.');
      let name=conversation.lead_name||conversation.phone;
      if(conversation.client_id){
        const {data,error}=await admin.from('clients').select('name').eq('law_firm_id',firm).eq('id',conversation.client_id).maybeSingle();
        if(error||!data)throw new SecurityError('Cliente não encontrado.',404);name=data.name;
      }
      const {error}=await admin.from('tasks').insert({id:requestId,law_firm_id:firm,client_id:conversation.client_id,title:'Retorno WhatsApp — '+name,description,responsible:profile.full_name,due_date:due,priority:'normal',status:'pendente',source:'whatsapp',related_entity:'whatsapp_conversation',related_entity_id:id});
      if(error?.code==='23505')throw new SecurityError('Este lembrete já foi registrado. Atualize a lista.',409);
      if(error)throw error;
      await recordSecurityEvent({lawFirmId:firm,authUserId:session.user.id,eventType:'whatsapp.reminder.created',entity:'task',entityId:requestId,req,metadata:{conversation_id:id}});
      return NextResponse.json({ok:true});
    }
    if(!['link','unlink'].includes(action))throw new SecurityError('Ação inválida.');
    const messageId=String(input.messageId||''),kind=String(input.kind||''),targetId=String(input.targetId||'');
    const original=await message(admin,firm,session.user.id,id,messageId);
    if(original.client_id&&original.client_id!==conversation.client_id)throw new SecurityError('O cliente da mensagem não corresponde ao cadastro atual.',409);
    await assertTarget(admin,firm,conversation.client_id,kind,targetId);
    if(action==='link'){
      const {error}=await admin.from(table).insert({law_firm_id:firm,conversation_id:id,message_id:messageId,target_kind:kind,target_id:targetId,created_by:session.user.id});
      if(error&&error.code!=='23505')throw error;
    }else{
      const {error}=await admin.from(table).delete().eq('law_firm_id',firm).eq('conversation_id',id).eq('message_id',messageId).eq('target_kind',kind).eq('target_id',targetId);
      if(error)throw error;
    }
    await recordSecurityEvent({lawFirmId:firm,authUserId:session.user.id,eventType:'whatsapp.message.'+action,entity:'whatsapp_message',entityId:messageId,req,metadata:{target_kind:kind,target_id:targetId}});
    return NextResponse.json({ok:true});
  }catch(error){return fail(error);}
}
