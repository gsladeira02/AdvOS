import {NextResponse} from 'next/server';
import {getCurrentProfile} from '@/lib/current';
import {createAdminSupabase} from '@/lib/supabase/admin';
import {enforceRateLimit} from '@/lib/security';
export const dynamic='force-dynamic';
export async function POST(){
  try{
    const {session,profile}=await getCurrentProfile(),admin=createAdminSupabase(),firm=profile.law_firm_id;
    await enforceRateLimit(admin,`user:${session.user.id}:wa-confirmed-notices`,30,60);
    const {data,error}=await admin.rpc('whatsapp_claim_confirmed_notices',{p_firm:firm,p_user:session.user.id});
    if(error)throw error;
    const notices=[];
    for(const row of data||[]){
      const {data:thread}=await admin.from('whatsapp_conversations').select('phone,lead_name,client_id').eq('law_firm_id',firm).eq('id',row.conversation_id).maybeSingle();
      if(!thread)continue;
      let name=thread.lead_name||thread.phone;
      if(thread.client_id){const {data:client}=await admin.from('clients').select('name').eq('law_firm_id',firm).eq('id',thread.client_id).maybeSingle();name=client?.name||name;}
      notices.push({name,externalId:row.external_id});
    }
    return NextResponse.json({ok:true,notices},{headers:{'Cache-Control':'no-store'}});
  }catch{return NextResponse.json({ok:false},{status:400});}
}
