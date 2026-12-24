import {NextResponse} from 'next/server';
import {getCurrentProfile,isAdminRole} from '@/lib/current';
import {createAdminSupabase} from '@/lib/supabase/admin';
import {syncMetaTemplates} from '@/lib/metaTemplateSync';
import {publicErrorMessage,readJsonBody} from '@/lib/security';
export const dynamic='force-dynamic';
export const maxDuration=60;
export async function POST(req:Request){
  try{
    const {profile}=await getCurrentProfile();
    const input=await readJsonBody(req,4096),manual=input.manual===true;
    if(manual&&!isAdminRole(profile.role))return NextResponse.json({ok:false,error:'Apenas administradores podem sincronizar manualmente.'},{status:403});
    const result=await syncMetaTemplates(profile.law_firm_id,manual);
    const admin=createAdminSupabase();
    const {data,error}=await admin.from('message_templates').select('id,name,slug,shortcut,category,body,active,meta_template_name,meta_template_language,meta_sync_status,meta_sync_ready').eq('law_firm_id',profile.law_firm_id).order('name');
    if(error)throw new Error('Não foi possível carregar os modelos.');
    return NextResponse.json({ok:true,...result,templates:data||[]});
  }catch(e){return NextResponse.json({ok:false,error:publicErrorMessage(e,'Não foi possível sincronizar os modelos da Meta.')},{status:400});}
}
