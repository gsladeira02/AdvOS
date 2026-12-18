import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { firstTextFromInboundMessage, getOrCreateConversation, getWhatsAppConfig } from '@/lib/whatsappApi';
import { normalizeBrazilPhone } from '@/lib/whatsapp';
import { readRawBody, verifyMetaWebhookSignature, SecurityError, assertTrustedMetaMediaUrl } from '@/lib/security';
import { assertSafeUploadedFile } from '@/lib/fileSecurity';
import { attachWhatsappMediaToClientFolder, ensureWhatsappLead } from '@/lib/whatsappCRM';
import { optimizeStoredDocument } from '@/lib/documentOptimization';
import { sendLeadAutoReplies } from '@/lib/whatsappAutoReplies';
import { googleAttributionFromInboundText, markTrackingClickMatched, metaAttributionFromMessage, stripTrackingReference } from '@/lib/leadAttribution';
import { recordWhatsappEvent } from '@/lib/whatsappOperations';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');

  if (mode !== 'subscribe' || !token || !challenge) {
    return new NextResponse('Webhook inválido', { status: 400 });
  }

  const admin = createAdminSupabase();
  const { data } = await admin
    .from('integration_settings')
    .select('id')
    .eq('provider', 'whatsapp')
    .eq('webhook_secret', token)
    .eq('enabled', true)
    .limit(1)
    .maybeSingle();

  if (!data) return new NextResponse('Token inválido', { status: 403 });
  return new NextResponse(challenge, { status: 200 });
}

function digits(value?: string | null) {
  return String(value || '').replace(/\D/g, '');
}

function findFirmByPhoneNumberId(rows: any[] | null, phoneNumberId?: string | null) {
  const target = digits(phoneNumberId);
  if (!target) return null;
  return (rows || []).find((row) => digits(row?.raw_settings?.phone_number_id) === target) || null;
}


function safeFileName(name: string) {
  return String(name || 'arquivo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'arquivo';
}

function extensionFromMime(mime?: string | null) {
  const clean = String(mime || '').toLowerCase();
  if (clean.includes('jpeg')) return 'jpg';
  if (clean.includes('png')) return 'png';
  if (clean.includes('webp')) return 'webp';
  if (clean.includes('pdf')) return 'pdf';
  if (clean.includes('mpeg')) return 'mp3';
  if (clean.includes('ogg')) return 'ogg';
  if (clean.includes('mp4')) return 'mp4';
  return 'bin';
}

async function cacheInboundMedia(admin: any, lawFirmId: string, mediaNode: any, messageType: string) {
  const mediaId = String(mediaNode?.id || '').trim();
  if (!mediaId) return { mediaUrl: null, storagePath: null, mimeType: mediaNode?.mime_type || null, fileSize: null, fileName: mediaNode?.filename || null };

  try {
    const config = await getWhatsAppConfig(lawFirmId);
    if (!config.configured) throw new Error('WhatsApp API não configurado.');

    const metaResponse = await fetch(`${config.baseUrl}/${mediaId}`, {
      headers: { Authorization: `Bearer ${config.token}` },
      cache: 'no-store',
    });
    const meta = await metaResponse.json().catch(() => ({}));
    if (!metaResponse.ok || !meta?.url) throw new Error(meta?.error?.message || 'Meta não retornou URL da mídia.');

    const trustedMediaUrl = assertTrustedMetaMediaUrl(meta.url);
    const fileResponse = await fetch(trustedMediaUrl, {
      headers: { Authorization: `Bearer ${config.token}` },
      cache: 'no-store',
    });
    if (!fileResponse.ok) throw new Error('Falha ao baixar mídia recebida.');

    const maxInboundMedia = 25 * 1024 * 1024;
    const declaredSize = Number(fileResponse.headers.get('content-length') || meta.file_size || 0);
    if (Number.isFinite(declaredSize) && declaredSize > maxInboundMedia) {
      throw new Error('Mídia recebida excede o limite seguro de 25 MB.');
    }

    const mimeType = meta.mime_type || mediaNode?.mime_type || fileResponse.headers.get('content-type') || 'application/octet-stream';
    const bytes = Buffer.from(await fileResponse.arrayBuffer());
    if (bytes.length > maxInboundMedia) throw new Error('Mídia recebida excede o limite seguro de 25 MB.');
    const baseName = safeFileName(mediaNode?.filename || `${messageType}-${mediaId}.${extensionFromMime(mimeType)}`);
    // Mídia recebida também passa pela mesma validação de conteúdo dos uploads manuais.
    assertSafeUploadedFile(baseName, mimeType, bytes);
    const processed = await optimizeStoredDocument({
      buffer: bytes,
      fileName: baseName,
      mimeType,
      convertToPdf: false,
    });
    assertSafeUploadedFile(processed.fileName, processed.mimeType, processed.buffer);
    const storedName = safeFileName(processed.fileName || baseName);
    const storagePath = `${lawFirmId}/whatsapp/inbound/${Date.now()}-${storedName}`;

    const upload = await admin.storage.from('documents').upload(storagePath, processed.buffer, {
      contentType: processed.mimeType,
      upsert: false,
    });
    if (upload.error) throw new Error(upload.error.message);

    return {
      mediaUrl: mediaId,
      storagePath,
      mimeType: processed.mimeType,
      fileSize: processed.storedBytes || null,
      fileName: storedName,
    };
  } catch (error) {
    console.error('Erro ao cachear mídia recebida do WhatsApp:', error);
    return {
      mediaUrl: mediaId,
      storagePath: null,
      mimeType: mediaNode?.mime_type || null,
      fileSize: null,
      fileName: mediaNode?.filename || null,
    };
  }
}

async function matchClient(lawFirmId: string, phone: string) {
  const admin = createAdminSupabase();
  const normalized = normalizeBrazilPhone(phone);
  const { data: clients } = await admin
    .from('clients')
    .select('id,name,phone,whatsapp')
    .eq('law_firm_id', lawFirmId);

  return (clients || []).find((client: any) => {
    return normalizeBrazilPhone(client.whatsapp) === normalized || normalizeBrazilPhone(client.phone) === normalized;
  }) || null;
}


async function saveInboundMessage(admin: any, payload: any) {
  const externalId = String(payload.external_id || '').trim();
  if (!externalId) throw new Error('Mensagem recebida sem identificador da Meta.');
  // A restrição UNIQUE em whatsapp_messages.external_id decide a concorrência.
  // Reentregas não sobrescrevem o conteúdo nem são contadas como novas.
  const { data, error } = await admin.from('whatsapp_messages').insert(payload).select('*').single();
  if (!error) return { message: data, inserted: true };
  if (error.code !== '23505') throw error;
  const {data: existing,error: existingError} = await admin.from('whatsapp_messages')
    .select('*').eq('law_firm_id',payload.law_firm_id).eq('external_id',externalId).maybeSingle();
  if (existingError || !existing) throw existingError || error;
  return {message:existing,inserted:false};
}

export async function POST(req: Request) {
  let payload: any;
  try {
    const rawBody = await readRawBody(req, 2 * 1024 * 1024);
    const appSecret = String(process.env.WHATSAPP_APP_SECRET || '').trim();

    // Em produção, eventos da Meta só são aceitos quando o corpo possui
    // X-Hub-Signature-256 válida, calculada com o App Secret da aplicação Meta.
    if (!appSecret && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ ok: false, error: 'Webhook não configurado com App Secret.' }, { status: 503 });
    }
    if (appSecret && !verifyMetaWebhookSignature(rawBody, req.headers.get('x-hub-signature-256'), appSecret)) {
      return NextResponse.json({ ok: false, error: 'Assinatura inválida.' }, { status: 401 });
    }

    payload = rawBody ? JSON.parse(rawBody) : {};
  } catch (error: any) {
    const status = error instanceof SecurityError ? error.status : 400;
    return NextResponse.json({ ok: false, error: 'Webhook inválido.' }, { status });
  }

  const admin = createAdminSupabase();

  const { data: integrations } = await admin
    .from('integration_settings')
    .select('law_firm_id,provider,enabled,raw_settings')
    .eq('provider', 'whatsapp')
    .eq('enabled', true);

  for (const entry of payload?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value || {};
      const phoneNumberId = value?.metadata?.phone_number_id;
      const firmIntegration = findFirmByPhoneNumberId(integrations || [], phoneNumberId);
      if (!firmIntegration?.law_firm_id) continue;

      const lawFirmId = firmIntegration.law_firm_id;
      const eventId = value?.calls?.[0]?.id || value?.messages?.[0]?.id || value?.message_echoes?.[0]?.id || value?.statuses?.[0]?.id || entry?.id || null;

      await admin.from('webhook_events').insert({
        law_firm_id: lawFirmId,
        provider: 'whatsapp',
        event_id: eventId,
        event_type: change?.field || 'messages',
        payload,
        processed_at: new Date().toISOString(),
      });

      // Mensagens revogadas enviadas pelo WhatsApp Business App/linked device
      // chegam como message_echoes com type=revoke e apontam para o WAMID original.
      for (const echo of value?.message_echoes || []) {
        if (String(echo?.type || '').toLowerCase() !== 'revoke') continue;
        const originalMessageId = String(echo?.revoke?.original_message_id || echo?.revoke?.message_id || '').trim();
        if (!originalMessageId) continue;
        await admin.from('whatsapp_messages').update({
          remote_deleted_at: new Date().toISOString(),
          remote_deleted_by: 'contact',
          remote_delete_source: change?.field || 'smb_message_echoes',
          updated_at: new Date().toISOString(),
        }).eq('law_firm_id', lawFirmId).eq('external_id', originalMessageId);
      }

      for (const message of value?.messages || []) {
        const phone = normalizeBrazilPhone(message.from);
        const contact = (value?.contacts || []).find((c: any) => normalizeBrazilPhone(c.wa_id) === phone);
        const client = await matchClient(lawFirmId, phone);
        const conversation = await getOrCreateConversation({
          lawFirmId,
          clientId: client?.id || null,
          phone,
          leadName: client?.name || contact?.profile?.name || null,
        });

        const messageType = String(message?.type || '').toLowerCase();
        const revokeNode = message?.revoked || message?.revoke || message?.deleted || message?.message_revoke || null;
        const revokedOriginalId = String(
          message?.revoke?.original_message_id || message?.revoked?.original_message_id ||
          revokeNode?.wamid || revokeNode?.message_id || revokeNode?.id ||
          message?.wamid || message?.message_id || message?.revoke_message_id || message?.revoked_message_id || ''
        ).trim();
        if (['revoked', 'revoke', 'deleted'].includes(messageType) || revokeNode) {
          if (revokedOriginalId) {
            await admin
              .from('whatsapp_messages')
              .update({
                remote_deleted_at: new Date().toISOString(),
                remote_deleted_by: 'contact',
                remote_delete_source: 'whatsapp_webhook',
                updated_at: new Date().toISOString(),
              })
              .eq('law_firm_id', lawFirmId)
              .eq('external_id', revokedOriginalId);
          }
          continue;
        }

        if (message.type === 'reaction') {
          const targetId = message?.reaction?.message_id;
          const emoji = message?.reaction?.emoji || null;
          if (targetId) {
            await admin
              .from('whatsapp_messages')
              .update({
                client_reaction_emoji: emoji || null,
                client_reacted_at: emoji ? new Date().toISOString() : null,
                updated_at: new Date().toISOString(),
              })
              .eq('law_firm_id', lawFirmId)
              .eq('external_id', targetId);
          }
          continue;
        }

        const rawInboundText = firstTextFromInboundMessage(message);
        const metaAttribution = metaAttributionFromMessage(message);
        const googleAttribution = metaAttribution ? null : await googleAttributionFromInboundText(admin, lawFirmId, rawInboundText);
        const leadAttribution = metaAttribution || googleAttribution;
        const visibleInboundText = googleAttribution ? (stripTrackingReference(rawInboundText) || rawInboundText) : rawInboundText;

        const inboundMedia = message?.image || message?.document || message?.video || message?.audio || message?.sticker || null;
        const cachedMedia = inboundMedia ? await cacheInboundMedia(admin, lawFirmId, inboundMedia, message.type || 'media') : null;

        const messageCreatedAt = message.timestamp
          ? new Date(Number(message.timestamp) * 1000).toISOString()
          : new Date().toISOString();

        const savedInbound = await saveInboundMessage(admin, {
          law_firm_id: lawFirmId,
          conversation_id: conversation.id,
          client_id: client?.id || null,
          direction: 'inbound',
          message_type: message.type || 'text',
          body: visibleInboundText,
          external_id: message.id,
          status: 'received',
          raw_payload: message,
          file_name: cachedMedia?.fileName || inboundMedia?.filename || null,
          file_size: cachedMedia?.fileSize || null,
          mime_type: cachedMedia?.mimeType || inboundMedia?.mime_type || null,
          media_url: cachedMedia?.mediaUrl || inboundMedia?.id || null,
          storage_path: cachedMedia?.storagePath || null,
          created_at: messageCreatedAt,
        });

        const savedInboundMessage=savedInbound.message;

        // Contato desconhecido vira lead, nunca cliente automaticamente.
        let leadRecord: any = null;
        if (!client?.id) {
          leadRecord = await ensureWhatsappLead(admin, {
            lawFirmId,
            conversationId: conversation.id,
            phone,
            name: contact?.profile?.name || conversation.lead_name || null,
            contactedAt: messageCreatedAt,
            firstMessage: visibleInboundText,
            attribution: leadAttribution,
          });

          if (leadAttribution && leadRecord?.source_platform === leadAttribution.source_platform) {
            await markTrackingClickMatched(admin, leadAttribution, {
              lawFirmId,
              conversationId: conversation.id,
              leadId: leadRecord?.id || null,
            });

            if (leadRecord?._wasCreated === true) {
              const platformLabel = leadAttribution.source_platform === 'meta' ? 'Meta Ads' : 'Google Ads';
              const adReference = leadAttribution.ad_name || leadAttribution.referral_headline || leadAttribution.ad_id || leadAttribution.creative_id || '';
              await recordWhatsappEvent(admin, {
                lawFirmId,
                conversationId: conversation.id,
                eventType: 'lead_attributed',
                description: `Lead qualificado automaticamente via ${platformLabel}${adReference ? ` · Anúncio: ${adReference}` : ''}.`,
                metadata: {
                  platform: leadAttribution.source_platform,
                  campaign_id: leadAttribution.campaign_id || null,
                  ad_id: leadAttribution.ad_id || null,
                  creative_id: leadAttribution.creative_id || null,
                  click_id: leadAttribution.click_id || leadAttribution.gclid || leadAttribution.gbraid || leadAttribution.wbraid || null,
                  qualification_score: leadRecord?.qualification_score || 0,
                  service_interest: leadRecord?.service_interest || null,
                },
              });
            }
          }
        }

        // Quando a conversa já pertence a um cliente, qualquer mídia recebida
        // entra automaticamente na Pasta do Cliente. O arquivo continua visível
        // também no histórico do WhatsApp, sem duplicar o objeto no Storage.
        if (client?.id && savedInboundMessage?.storage_path) {
          await attachWhatsappMediaToClientFolder(admin, {
            lawFirmId,
            clientId: client.id,
            message: savedInboundMessage,
          });
        }

        const reopenedDepartment = conversation?.closed_at
          ? (conversation?.closed_from_department === 'financeiro_juridico' ? 'financeiro_juridico' : 'atendimento')
          : (conversation?.department === 'financeiro_juridico' ? 'financeiro_juridico' : 'atendimento');

        const { error: conversationUpdateError } = savedInbound.inserted ? await admin
          .from('whatsapp_conversations')
          .update({
            client_id: client?.id || conversation.client_id || null,
            lead_name: client?.name || contact?.profile?.name || conversation.lead_name || null,
            status: 'aberta',
            department: reopenedDepartment,
            closed_at: null,
            ...(savedInbound.inserted ? {last_message_at: conversation.last_message_at && Date.parse(conversation.last_message_at) > Date.parse(messageCreatedAt) ? conversation.last_message_at : messageCreatedAt, unread_count: Number(conversation.unread_count || 0) + 1} : {}),
            updated_at: new Date().toISOString(),
          })
          .eq('id', conversation.id)
          .eq('law_firm_id', lawFirmId) : {error:null};

        if (conversationUpdateError) throw new Error(conversationUpdateError.message);

        // Respostas automáticas são exclusivas para contatos que ainda são leads.
        // O log por regra+conversa impede disparos duplicados mesmo se a Meta
        // reenviar o webhook. Regras com palavra-chave usam o texto desta mensagem.
        if (!client?.id) {
          await sendLeadAutoReplies(admin, {
            lawFirmId,
            conversationId: conversation.id,
            phone,
            leadName: contact?.profile?.name || conversation.lead_name || null,
            inboundText: visibleInboundText,
            inboundMessageId: savedInboundMessage?.id || null,
            department: reopenedDepartment,
            isNewLead: leadRecord?._wasCreated === true,
          });
        }
      }

      for (const status of value?.statuses || []) {
        const now = new Date().toISOString();
        const next = status.errors?.length ? 'failed' : String(status.status || '');
        const allowed: Record<string,string[]> = {sent:['sent','pending','queued','accepted'], failed:['sent','pending','queued','accepted','failed'], delivered:['sent','pending','queued','accepted','failed','delivered'], read:['sent','pending','queued','accepted','failed','delivered','read']};
        if (!status.id || !allowed[next]) continue;
        const seconds = Number(status.timestamp);
        const ms = seconds * 1000;
        const eventAt = Number.isFinite(ms) && ms > 0 && ms < 8640000000000000 ? new Date(ms).toISOString() : null;
        const target = () => admin.from('whatsapp_messages');
        // As datas são independentes: uma entrega atrasada pode chegar após a leitura.
        if (eventAt && (next === 'sent' || next === 'delivered' || next === 'read')) {
          const field = next === 'sent' ? 'sent_at' : next === 'delivered' ? 'delivered_at' : 'read_at';
          const {error: receiptError} = await target().update({[field]:eventAt,updated_at:now})
            .eq('law_firm_id',lawFirmId).eq('external_id',status.id).is(field,null);
          if (receiptError) throw receiptError;
        }
        const statusError = status.errors?.[0];
        const updates: any = { status: next, updated_at: now };
        if (next === 'failed') updates.error_message = statusError?.error_data?.details || statusError?.message || statusError?.title || (statusError?.code ? 'Erro '+statusError.code : null);
        if (next === 'delivered' || next === 'read') updates.error_message = null;
        const {data: updatedMessage,error: updateError} = await target().update(updates)
          .eq('law_firm_id',lawFirmId).eq('external_id',status.id).in('status',allowed[next])
          .select('id,conversation_id').maybeSingle();
        if (updateError) throw updateError;

        if (updatedMessage?.conversation_id) {
          await admin
            .from('whatsapp_conversations')
            .update({ updated_at: now })
            .eq('law_firm_id', lawFirmId)
            .eq('id', updatedMessage.conversation_id);
        }
      }
    }
  }

  return NextResponse.json({ ok: true });
}

