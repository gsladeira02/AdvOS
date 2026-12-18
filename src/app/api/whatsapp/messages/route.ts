import { NextResponse } from 'next/server';
import { publicErrorMessage } from '@/lib/security';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { clientIdFromVirtualConversationId, enrichMessagesWithSenderProfiles, isVirtualConversationId, virtualConversationId } from '@/lib/whatsappConversations';
import { loadWhatsappHistory } from '@/lib/whatsappHistory';
import { normalizeBrazilPhone } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

async function resolveConversation(admin: any, lawFirmId: string, requestedId: string) {
  if (!requestedId) return null;

  if (isVirtualConversationId(requestedId)) {
    const clientId = clientIdFromVirtualConversationId(requestedId);
    if (!clientId) return null;

    const { data: client, error: clientError } = await admin
      .from('clients')
      .select('id,law_firm_id,name,phone,whatsapp')
      .eq('law_firm_id', lawFirmId)
      .eq('id', clientId)
      .maybeSingle();

    if (clientError) throw new Error(clientError.message);

    const phone = normalizeBrazilPhone(client?.whatsapp || client?.phone || '');
    if (!client?.id || !phone) return null;

    // Contato virtual: não criamos conversa real só por abrir/pesquisar o cliente.
    // A conversa real só nasce quando uma mensagem é enviada ou recebida.
    return {
      id: virtualConversationId(client.id),
      law_firm_id: lawFirmId,
      client_id: client.id,
      phone,
      lead_name: client.name || phone,
      status: 'contato',
      last_message_at: null,
      unread_count: 0,
      virtual: true,
      clients: { id: client.id, name: client.name, whatsapp: client.whatsapp, phone: client.phone },
    };
  }

  const { data: conversation, error } = await admin
    .from('whatsapp_conversations')
    .select('*, clients(id,name,whatsapp,phone)')
    .eq('law_firm_id', lawFirmId)
    .eq('id', requestedId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return conversation || null;
}

export async function GET(req: Request) {
  try {
    const { session, profile } = await getCurrentProfile();
    const admin = createAdminSupabase();
    const url = new URL(req.url);
    const requestedId = String(url.searchParams.get('conversationId') || '').trim();

    const conversation = await resolveConversation(admin, profile.law_firm_id, requestedId);
    if (!conversation?.id) {
      return NextResponse.json({ ok: true, conversationId: '', conversation: null, messages: [], fetchedAt: new Date().toISOString() }, {
        headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate' },
      });
    }

    if (conversation.virtual) {
      return NextResponse.json({
        ok: true,
        conversationId: conversation.id,
        conversation,
        messages: [],
        fetchedAt: new Date().toISOString(),
      }, { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate' } });
    }

    const cursor = String(url.searchParams.get('before') || '');
    const search = String(url.searchParams.get('q') || '').trim().slice(0, 300);
    const gallery = String(url.searchParams.get('gallery')||'');
    const page = await loadWhatsappHistory(admin, profile.law_firm_id, session.user.id, conversation.id, cursor, search, gallery);
    // Revalidate loaded IDs explicitly, including older pages, after a delete.
    const knownIds = String(url.searchParams.get('known') || '').split(',').filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 150);
    const excludedMessageIds = new Set(page.excludedMessageIds);
    let knownMessages: any[] = [];
    if (knownIds.length) {
      const { data: known, error: knownError } = await admin.from('whatsapp_messages').select('*')
        .eq('law_firm_id', profile.law_firm_id).eq('conversation_id', conversation.id).in('id', knownIds);
      const { data: hidden, error: hiddenError } = await admin.from('whatsapp_message_user_hides').select('message_id')
        .eq('law_firm_id', profile.law_firm_id).eq('auth_user_id', session.user.id).in('message_id', knownIds);
      if (knownError || hiddenError) throw knownError || hiddenError;
      for (const row of known || []) if (row.deleted_at) excludedMessageIds.add(String(row.id));
      for (const row of hidden || []) excludedMessageIds.add(String(row.message_id));
      knownMessages = await enrichMessagesWithSenderProfiles(admin, profile.law_firm_id, (known||[]).filter((row:any)=>!excludedMessageIds.has(String(row.id))));
    }

    if (!cursor && !search && !gallery && Number(conversation.unread_count || 0) > 0) {
      await admin
        .from('whatsapp_conversations')
        .update({ unread_count: 0, updated_at: new Date().toISOString() })
        .eq('id', conversation.id)
        .eq('law_firm_id', profile.law_firm_id);
    }

    return NextResponse.json({
      ok: true,
      conversationId: conversation.id,
      conversation,
      messages: [...page.messages, ...knownMessages.filter(row=>!page.messages.some((m:any)=>m.id===row.id))],
      nextCursor: page.nextCursor,
      excludedMessageIds: Array.from(excludedMessageIds),
      fetchedAt: new Date().toISOString(),
    }, { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate' } });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: publicErrorMessage(error, 'Erro ao carregar mensagens.') }, { status: 400 });
  }
}

