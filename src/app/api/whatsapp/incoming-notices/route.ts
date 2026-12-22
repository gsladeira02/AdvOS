import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { publicErrorMessage } from '@/lib/security';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

// IDs only: the desktop may alert without downloading client names or message content.
export async function GET() {
  try {
    const { session, profile } = await getCurrentProfile();
    const admin = createAdminSupabase();
    const firmId = profile.law_firm_id;
    const { data: messages, error: messageError } = await admin.from('whatsapp_messages')
      .select('id,conversation_id')
      .eq('law_firm_id', firmId)
      .eq('direction', 'inbound')
      .like('external_id', 'wamid.%')
      .is('deleted_at', null)
      .is('remote_deleted_at', null)
      .gte('created_at', new Date(Date.now() - 900_000).toISOString())
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(200);
    if (messageError) throw messageError;
    const conversationIds = Array.from(new Set((messages || []).map(row => row.conversation_id).filter(Boolean)));
    const muted = new Set<string>();
    if (conversationIds.length) {
      const { data, error } = await admin.from('whatsapp_personal_preferences')
        .select('target_id')
        .eq('law_firm_id', firmId)
        .eq('auth_user_id', session.user.id)
        .eq('target_kind', 'conversation')
        .eq('preference', 'muted')
        .eq('value', 'true')
        .in('target_id', conversationIds);
      if (error) throw error;
      for (const preference of data || []) muted.add(preference.target_id);
    }
    return NextResponse.json({
      ok: true,
      scope: session.user.id + ':' + firmId,
      events: (messages || []).map(row => ({ id: row.id, muted: muted.has(row.conversation_id) })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: publicErrorMessage(error, 'Não foi possível verificar novas mensagens.') }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
}
