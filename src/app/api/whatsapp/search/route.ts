import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { enforceRateLimit, publicErrorMessage } from '@/lib/security';
import { historySearchPattern, parseHistoryCursor, WHATSAPP_HISTORY_PAGE_SIZE } from '@/lib/whatsappHistory';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export async function GET(req: Request) {
  try {
    const {session,profile}=await getCurrentProfile(),admin=createAdminSupabase();
    const url=new URL(req.url);
    const term=String(url.searchParams.get('q')||'').trim().slice(0,300);
    if(term.length<2)return NextResponse.json({ok:true,matches:[],nextCursor:null});
    await enforceRateLimit(admin,`user:${session.user.id}:whatsapp-global-search`,90,60);
    const cursor=parseHistoryCursor(url.searchParams.get('before')||'');
    let query=admin.from('whatsapp_messages').select('id,conversation_id,body,created_at,direction')
      .eq('law_firm_id',profile.law_firm_id).is('deleted_at',null).ilike('body',historySearchPattern(term))
      .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(WHATSAPP_HISTORY_PAGE_SIZE+1);
    if(cursor)query=query.or(`created_at.lt.${cursor.date},and(created_at.eq.${cursor.date},id.lt.${cursor.id})`);
    const {data,error}=await query;if(error)throw error;
    const rows=(data||[]).slice(0,WHATSAPP_HISTORY_PAGE_SIZE),last=rows[rows.length-1];
    const nextCursor=data&&data.length>WHATSAPP_HISTORY_PAGE_SIZE&&last?`${last.created_at}|${last.id}`:null;
    if(!rows.length)return NextResponse.json({ok:true,matches:[],nextCursor},{headers:{'Cache-Control':'no-store'}});
    const ids=rows.map(row=>row.id);
    const {data:hides,error:hideError}=await admin.from('whatsapp_message_user_hides').select('message_id')
      .eq('law_firm_id',profile.law_firm_id).eq('auth_user_id',session.user.id).in('message_id',ids);
    if(hideError)throw hideError;
    const hidden=new Set((hides||[]).map(row=>row.message_id));
    const conversationIds=Array.from(new Set(rows.map(row=>row.conversation_id).filter(Boolean)));
    if(!conversationIds.length)return NextResponse.json({ok:true,matches:[],nextCursor},{headers:{'Cache-Control':'no-store'}});
    const {data:conversations,error:conversationError}=await admin.from('whatsapp_conversations')
      .select('id,phone,lead_name,department,closed_at,closed_from_department,client_id,clients(id,name)')
      .eq('law_firm_id',profile.law_firm_id).in('id',conversationIds);
    if(conversationError)throw conversationError;
    const byId=new Map((conversations||[]).map(row=>[row.id,row]));
    const matches=rows.filter(row=>!hidden.has(row.id)&&byId.has(row.conversation_id)).map(row=>({...row,conversation:byId.get(row.conversation_id)}));
    return NextResponse.json({ok:true,matches,nextCursor},{headers:{'Cache-Control':'no-store'}});
  } catch(error:any) {
    return NextResponse.json({ok:false,error:publicErrorMessage(error,'Não foi possível pesquisar mensagens.')},{status:400});
  }
}
