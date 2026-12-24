import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getOrCreateConversation } from '@/lib/whatsappApi';
import { sendWhatsAppMediaBuffer, sendWhatsAppText, MetaSendRejectedError } from '@/lib/whatsappApi';
import { reserveWhatsappRequest,finishWhatsappRequest,SendRequestConflict,type RequestReservation } from '@/lib/whatsappRequestLedger';
import { normalizeBrazilPhone } from '@/lib/whatsapp';
import { readJsonBody, enforceRateLimit, publicErrorMessage, SecurityError } from '@/lib/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

function str(value: any) { return String(value || '').trim(); }

export async function POST(req: Request) {
  let reservation:RequestReservation|null=null;let dispatched=false;let sentCount=0;
  try {
    const { session, profile } = await getCurrentProfile();
    const admin = createAdminSupabase();
    await enforceRateLimit(admin, `user:${session.user.id}:whatsapp-forward`, 60, 60);
    const body = await readJsonBody(req, 65536);
    const messageIds = Array.isArray(body.messageIds) ? body.messageIds.map(str).filter(Boolean) : [];
    const messageId = str(body.messageId);
    const ids = messageIds.length ? Array.from(new Set(messageIds)) : (messageId ? [messageId] : []);
    const targetPhone = normalizeBrazilPhone(str(body.targetPhone || body.phone));
    const targetClientId = str(body.targetClientId || body.clientId) || null;
    if (!ids.length || ids.length>50) throw new Error('Selecione de 1 a 50 mensagens.');
    if (!targetPhone) throw new Error('Contato de destino sem WhatsApp válido.');

    const { data: messages, error: messageError } = await admin
      .from('whatsapp_messages')
      .select('*')
      .eq('law_firm_id', profile.law_firm_id)
      .in('id', ids)
      .is('deleted_at', null);
    if (messageError) throw new Error(messageError.message);
    if (!messages?.length || messages.length !== ids.length) throw new Error('Uma ou mais mensagens não foram encontradas.');

    const {data:hidden,error:hideError}=await admin.from('whatsapp_message_user_hides').select('message_id')
      .eq('law_firm_id',profile.law_firm_id).eq('auth_user_id',session.user.id).in('message_id',ids);
    if(hideError||hidden?.length)throw new Error('Uma ou mais mensagens estão indisponíveis.');
    const reserved=await reserveWhatsappRequest(admin,profile.law_firm_id,session.user.id,str(body.requestId),['forward',targetPhone,targetClientId,[...ids].sort()]);
    if(reserved.replay)return NextResponse.json({...reserved.replay,sentCount:ids.length});
    reservation=reserved.reservation;
    const targetConversation = await getOrCreateConversation({ lawFirmId: profile.law_firm_id, clientId: targetClientId, phone: targetPhone });
    const orderedMessages = [...messages].sort((a: any, b: any) => new Date(a?.created_at || 0).getTime() - new Date(b?.created_at || 0).getTime());
    let result: any = null;

    for (const message of orderedMessages) {
      dispatched=false;
      const dispatch={beforeDispatch:()=>{dispatched=true;},signal:AbortSignal.timeout(25000)};
      const type = String(message.message_type || 'text').toLowerCase();
      const mediaType = ['image', 'video', 'audio', 'document', 'sticker'].includes(type);
      if (mediaType) {
        const storagePath = str(message.storage_path || message.raw_payload?.advos_storage_path);
        if (!storagePath||!storagePath.startsWith(profile.law_firm_id+'/')||storagePath.split('/').includes('..')) throw new Error(`O arquivo da mensagem ${message.id} não está disponível para encaminhamento.`);
        const download = await admin.storage.from('documents').download(storagePath);
        if (download.error || !download.data) throw new Error(download.error?.message || 'Não foi possível recuperar um dos arquivos para encaminhamento.');
        const buffer = Buffer.from(await download.data.arrayBuffer());
        result = await sendWhatsAppMediaBuffer({
          lawFirmId: profile.law_firm_id,
          to: targetPhone,
          buffer,
          mimeType: String(message.mime_type || 'application/octet-stream'),
          fileName: String(message.file_name || 'arquivo'),
          fileSize: Number(message.file_size || buffer.length),
          caption: str(message.body) || null,
          clientId: targetClientId || targetConversation.client_id || null,
          sentBy: session.user.id,
          dispatch,
          storagePath,
        });
      } else {
        const text = str(message.body);
        if (!text) throw new Error('Uma das mensagens não possui conteúdo encaminhável.');
        result = await sendWhatsAppText({
          lawFirmId: profile.law_firm_id,
          to: targetPhone,
          message: text,
          clientId: targetClientId || targetConversation.client_id || null,
          sentBy: session.user.id,
          dispatch,
        });
      }
      sentCount++;
    }
    await finishWhatsappRequest(reservation,'accepted',result);
    return NextResponse.json({ ok: true, apiSent: sentCount>0, sentCount, conversationId: result?.conversationId || targetConversation.id, externalId: result?.externalId || null,payload:result?.payload,message:result?.message });
  } catch (error: any) {
    const status = error instanceof SecurityError ? error.status : 400;
    const retryAllowed=error instanceof SendRequestConflict?error.retryAllowed:sentCount===0&&(!dispatched||error instanceof MetaSendRejectedError);
    await finishWhatsappRequest(reservation,retryAllowed?'rejected':'uncertain');
    return NextResponse.json({ ok: false,retryAllowed,sentCount,error:retryAllowed||error instanceof SendRequestConflict?publicErrorMessage(error, 'Não foi possível encaminhar a mensagem.'):(sentCount?sentCount+' mensagem(ns) confirmada(s). ':'')+'Confira o histórico do destinatário antes de encaminhar novamente.' }, { status });
  }
}

