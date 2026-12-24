import { createAdminSupabase } from '@/lib/supabase/admin';
import { safeIntegrationBaseUrl } from '@/lib/integrations';
import { normalizeBrazilPhone } from '@/lib/whatsapp';
import { metaMapping, normalizeMetaClientParameters } from '@/lib/metaTemplateSyncRules';
import { validateApprovedTemplate, validateTemplateParameters } from '@/lib/metaTemplateValidation';

export type WhatsAppConfig = {
  row: any;
  enabled: boolean;
  configured: boolean;
  token: string;
  baseUrl: string;
  phoneNumberId: string;
  wabaId: string;
  businessPhone: string;
  verifyToken: string;
};

function unmarkdownUrl(value: string) {
  const input = String(value || '').trim();
  const markdown = input.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
  return markdown?.[2] || input;
}

function normalizeBaseUrl(url: string) {
  const clean = unmarkdownUrl(url)
    .trim()
    .replace(/^<|>$/g, '')
    .replace(/^['"]|['"]$/g, '')
    .replace(/\s+/g, '')
    .replace(/\/+$/, '');

  // O AdvOS precisa apenas da base da Graph API. Caso o usuário cole o endpoint
  // completo /{phone-number-id}/messages, removemos esse trecho para evitar URL inválida.
  const match = clean.match(/^(https:\/\/graph\.facebook\.com\/v[0-9.]+)/i);
  if (match?.[1]) return match[1];

  return clean;
}

function normalizeAccessToken(value: string) {
  return String(value || '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .replace(/^['"]|['"]$/g, '')
    .replace(/\s+/g, '');
}

function graphErrorMessage(payload: any) {
  const error = payload?.error || payload;
  const message = error?.error_data?.details || error?.message || payload?.message || 'Erro ao enviar mensagem pela API oficial do WhatsApp.';
  const code = error?.code ? ` Código ${error.code}${error?.error_subcode ? `/${error.error_subcode}` : ''}.` : '';
  return `${message}${code}`;
}

function isCustomerCareWindowError(payloadOrMessage: any) {
  const text = typeof payloadOrMessage === 'string'
    ? payloadOrMessage
    : graphErrorMessage(payloadOrMessage);
  const normalized = String(text || '').toLowerCase();
  return normalized.includes('24 hours')
    || normalized.includes('24 horas')
    || normalized.includes('customer last replied')
    || normalized.includes('outside the allowed window')
    || normalized.includes('janela de atendimento');
}

function friendlyWhatsAppError(payload: any) {
  const message = graphErrorMessage(payload);
  if (isCustomerCareWindowError(message)) {
    return 'Janela de atendimento encerrada: passaram mais de 24h desde a última resposta do cliente. Pela API oficial, a Meta só permite iniciar a conversa com um template oficial aprovado. Configure o nome do template Meta no modelo de mensagem ou use Abrir Web.';
  }
  return message;
}

function normalizeTemplateName(value?: string | null) {
  return String(value || '')
    .trim()
    .replace(/^\/+/, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
}

function cleanTemplateLanguage(value?: string | null) {
  return String(value || 'pt_BR').trim() || 'pt_BR';
}

function templateComponents(parameters?: string[] | null, names?:string[]) {
  // A ordem dos parâmetros é posicional e precisa ser preservada.
  // Remover valores vazios desloca os índices e faz a Meta rejeitar o template
  // quando o modelo aprovado espera, por exemplo, quatro parâmetros.
  const values = (parameters || []).map((value) => {
    const text = String(value ?? '').trim();
    return text || '—';
  });
  if (!values.length) return undefined;
  return [{
    type: 'body',
    parameters: values.map((text,index) => ({ type: 'text', text, ...(names?.[index]?{parameter_name:names[index]}:{}) })),
  }];
}

function nowIso() {
  return new Date().toISOString();
}

export function defaultWhatsAppBaseUrl(version = 'v26.0') {
  const cleanVersion = String(version || 'v26.0').trim().replace(/^\/+/, '') || 'v26.0';
  return `https://graph.facebook.com/${cleanVersion}`;
}

export async function getWhatsAppConfig(lawFirmId: string): Promise<WhatsAppConfig> {
  const admin = createAdminSupabase();
  const { data } = await admin
    .from('integration_settings')
    .select('provider,enabled,environment,api_token,token_last4,api_base_url,webhook_secret,default_billing_type,status,notes,raw_settings')
    .eq('law_firm_id', lawFirmId)
    .eq('provider', 'whatsapp')
    .maybeSingle();

  const raw = (data?.raw_settings || {}) as Record<string, any>;
  const token = normalizeAccessToken(data?.api_token || process.env.WHATSAPP_ACCESS_TOKEN || '');
  const phoneNumberId = String(raw.phone_number_id || process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim().replace(/\D/g, '');
  const wabaId = String(raw.waba_id || process.env.WHATSAPP_WABA_ID || '').trim().replace(/\D/g, '');
  const businessPhone = raw.business_phone || process.env.WHATSAPP_BUSINESS_PHONE || '';
  const version = raw.graph_version || process.env.WHATSAPP_GRAPH_VERSION || 'v26.0';
  const baseUrl = safeIntegrationBaseUrl('whatsapp', data?.environment || 'producao', data?.api_base_url || process.env.WHATSAPP_API_BASE_URL || defaultWhatsAppBaseUrl(version));
  const verifyToken = data?.webhook_secret || process.env.WHATSAPP_VERIFY_TOKEN || '';

  return {
    row: data,
    enabled: Boolean(data?.enabled),
    configured: Boolean(data?.enabled && token && phoneNumberId),
    token,
    baseUrl,
    phoneNumberId,
    wabaId,
    businessPhone,
    verifyToken,
  };
}

// A client identifier must belong to the active firm and the actual recipient.
export async function assertWhatsappRecipientClient(lawFirmId:string, clientId:string|null|undefined, phone:string) {
  if(!clientId)return;
  const admin=createAdminSupabase();
  const {data:client,error}=await admin.from('clients').select('id,phone,whatsapp,name')
    .eq('law_firm_id',lawFirmId).eq('id',clientId).maybeSingle();
  if(error||!client||![client.phone,client.whatsapp].some(value=>normalizeBrazilPhone(value||'')===phone)) {
    throw new Error('O telefone não corresponde ao cliente informado.');
  }
  return client;
}

export class MetaSendRejectedError extends Error {}

type DispatchMetadata = { callbackData?: string; beforeDispatch?: () => void; signal?: AbortSignal };

export async function sendWhatsAppText(input: {
  lawFirmId: string;
  to: string;
  message: string;
  clientId?: string | null;
  sentBy?: string | null;
  automation?: { ruleId?: string | null; ruleName?: string | null } | null;
  replyToId?: string | null;
  dispatch?: DispatchMetadata;
}) {
  const config = await getWhatsAppConfig(input.lawFirmId);
  if (!config.configured) {
    throw new Error('WhatsApp API não configurado. Preencha Access Token e Phone Number ID em Integrações.');
  }

  const to = normalizeBrazilPhone(input.to);
  await assertWhatsappRecipientClient(input.lawFirmId,input.clientId,to);
  if (!to) throw new Error('Telefone/WhatsApp do cliente não informado.');

  const body = String(input.message || '').trim();
  if (!body) throw new Error('Mensagem vazia.');

  let replyExternalId: string | null = null;
  if (input.replyToId) {
    const admin = createAdminSupabase();
    const { data: original, error } = await admin.from('whatsapp_messages')
      .select('external_id,conversation_id,status').eq('law_firm_id', input.lawFirmId)
      .eq('id', input.replyToId).is('deleted_at', null).maybeSingle();
    if (error || !original?.external_id || original.status === 'failed') throw new Error('Mensagem original indisponível para resposta.');
    if(input.sentBy){
      const {data:hidden,error:hideError}=await admin.from('whatsapp_message_user_hides').select('message_id').eq('law_firm_id',input.lawFirmId).eq('auth_user_id',input.sentBy).eq('message_id',input.replyToId).maybeSingle();
      if(hideError||hidden)throw new Error('Mensagem original indisponível para resposta.');
    }
    const { data: originalConversation, error: conversationError } = await admin.from('whatsapp_conversations')
      .select('phone').eq('law_firm_id', input.lawFirmId).eq('id', original.conversation_id).maybeSingle();
    if (conversationError || !originalConversation || normalizeBrazilPhone(originalConversation.phone) !== to) throw new Error('A mensagem original pertence a outra conversa.');
    replyExternalId = original.external_id;
  }
  const endpoint = `${config.baseUrl}/${config.phoneNumberId}/messages`;
  input.dispatch?.beforeDispatch?.();
  const response = await fetch(endpoint, {
    signal: input.dispatch?.signal,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      ...(input.dispatch?.callbackData ? {biz_opaque_callback_data:input.dispatch.callbackData}:{}),
      ...(replyExternalId ? { context: { message_id: replyExternalId } } : {}),
      text: {
        preview_url: true,
        body,
      },
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if(response.status>=400&&response.status<500&&response.status!==408&&payload?.error)throw new MetaSendRejectedError(friendlyWhatsAppError(payload));
    throw new Error('Não foi possível confirmar a resposta da Meta. Confira o histórico antes de reenviar.');
  }

  const externalId = payload?.messages?.[0]?.id || null;
  if(!externalId)throw new Error('A Meta não confirmou o identificador da mensagem. Confira a conversa antes de reenviar.');
  const admin = createAdminSupabase();
  const conversation = await getOrCreateConversation({ lawFirmId: input.lawFirmId, clientId: input.clientId, phone: to });

  let { data: savedMessage, error: savedMessageError } = await admin.from('whatsapp_messages').insert({
    law_firm_id: input.lawFirmId,
    conversation_id: conversation.id,
    client_id: input.clientId || conversation.client_id || null,
    direction: 'outbound',
    message_type: 'text',
    body,
    external_id: externalId,
    status: payload?.messages?.[0]?.message_status==='held_for_quality_assessment'?'pending':'sent',
    sent_by: input.sentBy || null,
    raw_payload: input.automation
      ? { ...payload, advos: { automated: true, auto_reply_rule_id: input.automation.ruleId || null, auto_reply_rule_name: input.automation.ruleName || 'Resposta automática' } }
      : input.dispatch?.callbackData?.startsWith('advos-schedule:') ? {...payload,advos:{scheduled:true,job_id:input.dispatch.callbackData.slice('advos-schedule:'.length)}} : replyExternalId ? { ...payload, context: { id: replyExternalId } } : payload,
  }).select('*').single();

  if(savedMessageError?.code==='23505'&&input.dispatch?.callbackData?.startsWith('advos-schedule:')){
    const recovered=await admin.from('whatsapp_messages').select('*').eq('law_firm_id',input.lawFirmId).eq('conversation_id',conversation.id).eq('external_id',externalId).maybeSingle();
    if(recovered.data&&!recovered.error){savedMessage=recovered.data;savedMessageError=null;}
  }
  if (savedMessageError) throw new Error(savedMessageError.message);

  await admin
    .from('whatsapp_conversations')
    .update({
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation.id)
    .eq('law_firm_id', input.lawFirmId);

  return { apiSent: true, payload, externalId, conversationId: conversation.id, message: savedMessage };
}


export async function sendWhatsAppTemplate(input: {
  lawFirmId: string;
  to: string;
  templateName: string;
  language?: string | null;
  parameters?: string[] | null;
  renderedBody?: string | null;
  validateApproved?: boolean;
  clientId?: string | null;
  sentBy?: string | null;
  dispatch?: DispatchMetadata;
}) {
  const config = await getWhatsAppConfig(input.lawFirmId);
  if (!config.configured) {
    throw new Error('WhatsApp API não configurado. Preencha Access Token e Phone Number ID em Integrações.');
  }

  const to = normalizeBrazilPhone(input.to);
  const recipient=await assertWhatsappRecipientClient(input.lawFirmId,input.clientId,to);
  if (!to) throw new Error('Telefone/WhatsApp do cliente não informado.');

  const templateName = normalizeTemplateName(input.templateName);
  if (!templateName) throw new Error('Template oficial da Meta não informado no modelo de mensagem.');

  const payloadBody: any = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'template',
    ...(input.dispatch?.callbackData ? {biz_opaque_callback_data:input.dispatch.callbackData}:{}),
    template: {
      name: templateName,
      language: { code: cleanTemplateLanguage(input.language) },
    },
  };

  let parameterNames:string[]|undefined,parameters=input.parameters||[],renderedBody=input.renderedBody;
  if(input.validateApproved){
    if(config.wabaId){
      const query=new URLSearchParams({name:templateName,fields:'name,language,status,components',limit:'100'});
      const verification=await fetch(`${config.baseUrl}/${config.wabaId}/message_templates?${query}`,{headers:{Authorization:`Bearer ${config.token}`},cache:'no-store'});
      const approved=await verification.json().catch(()=>({}));
      if(!verification.ok)throw new Error('Não foi possível validar o modelo na Meta. Verifique a permissão whatsapp_business_management em Integrações.');
      const official=approved.data?.find((entry:any)=>entry.name===templateName&&entry.language===cleanTemplateLanguage(input.language));
      if(official){
        let local:{body:string}|undefined;
        if(!metaMapping(official).ready){
          const {data,error}=await createAdminSupabase().from('message_templates').select('body').eq('law_firm_id',input.lawFirmId).eq('meta_template_name',templateName).eq('meta_template_language',cleanTemplateLanguage(input.language)).eq('active',true).limit(1).maybeSingle();
          if(!error&&data)local=data;
        }
        const normalized=normalizeMetaClientParameters(official,parameters,local,recipient?.name);
        parameters=normalized.parameters;renderedBody=normalized.body||renderedBody;
      }
      parameterNames=validateApprovedTemplate(official,parameters);
    }else{
      // Older setups may omit the WABA ID. Validate the saved body before sending;
      // the Meta send endpoint remains authoritative for approval and language.
      const admin=createAdminSupabase();
      const {data,error}=await admin.from('message_templates').select('body,meta_template_language').eq('law_firm_id',input.lawFirmId).eq('meta_template_name',templateName).eq('active',true);
      if(error)throw new Error('Não foi possível validar os parâmetros do modelo salvo.');
      const local=data?.find(entry=>cleanTemplateLanguage(entry.meta_template_language)===cleanTemplateLanguage(input.language));
      if(!local)throw new Error('Cadastre o modelo oficial e o idioma em Modelos de mensagem.');
      const normalized=normalizeMetaClientParameters({name:templateName,components:[{type:'BODY',text:local.body}]},parameters,local,recipient?.name);
      parameters=normalized.parameters;renderedBody=normalized.body||renderedBody;
      validateTemplateParameters(local.body,parameters);
    }
  }
  const components = templateComponents(parameters,parameterNames);
  if (components) payloadBody.template.components = components;

  const endpoint = `${config.baseUrl}/${config.phoneNumberId}/messages`;
  input.dispatch?.beforeDispatch?.();
  const response = await fetch(endpoint, {
    signal: input.dispatch?.signal,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payloadBody),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if(response.status>=400&&response.status<500&&response.status!==408&&payload?.error)throw new MetaSendRejectedError(friendlyWhatsAppError(payload));
    throw new Error('Não foi possível confirmar a resposta da Meta. Confira o histórico antes de reenviar.');
  }

  const externalId = payload?.messages?.[0]?.id || null;
  if(!externalId)throw new Error('A Meta não confirmou o identificador da mensagem. Confira a conversa antes de reenviar.');
  const admin = createAdminSupabase();
  const conversation = await getOrCreateConversation({ lawFirmId: input.lawFirmId, clientId: input.clientId, phone: to });
  const body = String(renderedBody || `[Template oficial: ${templateName}]`).trim();

  let { data: savedMessage, error: savedMessageError } = await admin.from('whatsapp_messages').insert({
    law_firm_id: input.lawFirmId,
    conversation_id: conversation.id,
    client_id: input.clientId || conversation.client_id || null,
    direction: 'outbound',
    message_type: 'template',
    body,
    external_id: externalId,
    status: payload?.messages?.[0]?.message_status==='held_for_quality_assessment'?'pending':'sent',
    sent_by: input.sentBy || null,
    raw_payload: {
      ...payload,
      advos_template_name: templateName,
      advos_template_language: cleanTemplateLanguage(input.language),
      advos_template_parameters: parameters,
      ...(input.dispatch?.callbackData?.startsWith('advos-schedule:')?{advos:{scheduled:true,job_id:input.dispatch.callbackData.slice('advos-schedule:'.length)}}:{}),
    },
  }).select('*').single();

  if(savedMessageError?.code==='23505'&&input.dispatch?.callbackData?.startsWith('advos-schedule:')){
    const recovered=await admin.from('whatsapp_messages').select('*').eq('law_firm_id',input.lawFirmId).eq('conversation_id',conversation.id).eq('external_id',externalId).maybeSingle();
    if(recovered.data&&!recovered.error){savedMessage=recovered.data;savedMessageError=null;}
  }
  if (savedMessageError) throw new Error(savedMessageError.message);

  await admin
    .from('whatsapp_conversations')
    .update({
      last_message_at: nowIso(),
      updated_at: nowIso(),
    })
    .eq('id', conversation.id)
    .eq('law_firm_id', input.lawFirmId);

  return { apiSent: true, payload, externalId, conversationId: conversation.id, message: savedMessage };
}


function mediaTypeFromMime(mimeType: string, fileName = '') {
  const mime = String(mimeType || '').toLowerCase();
  const name = String(fileName || '').toLowerCase();
  if (mime === 'image/webp' || name.endsWith('.webp')) return 'sticker';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

function mediaPayload(type: string, url: string, caption?: string | null, filename?: string | null) {
  const cleanCaption = String(caption || '').trim();
  const cleanFilename = String(filename || '').trim();

  if (type === 'image') {
    return { type: 'image', image: { link: url, ...(cleanCaption ? { caption: cleanCaption } : {}) } };
  }
  if (type === 'video') {
    return { type: 'video', video: { link: url, ...(cleanCaption ? { caption: cleanCaption } : {}) } };
  }
  if (type === 'audio') {
    return { type: 'audio', audio: { link: url } };
  }
  if (type === 'sticker') {
    return { type: 'sticker', sticker: { link: url } };
  }
  return {
    type: 'document',
    document: {
      link: url,
      ...(cleanFilename ? { filename: cleanFilename } : {}),
      ...(cleanCaption ? { caption: cleanCaption } : {}),
    },
  };
}

function mediaPayloadById(type: string, mediaId: string, caption?: string | null, filename?: string | null) {
  const cleanCaption = String(caption || '').trim();
  const cleanFilename = String(filename || '').trim();

  if (type === 'image') {
    return { type: 'image', image: { id: mediaId, ...(cleanCaption ? { caption: cleanCaption } : {}) } };
  }
  if (type === 'video') {
    return { type: 'video', video: { id: mediaId, ...(cleanCaption ? { caption: cleanCaption } : {}) } };
  }
  if (type === 'audio') {
    return { type: 'audio', audio: { id: mediaId } };
  }
  if (type === 'sticker') {
    return { type: 'sticker', sticker: { id: mediaId } };
  }
  return {
    type: 'document',
    document: {
      id: mediaId,
      ...(cleanFilename ? { filename: cleanFilename } : {}),
      ...(cleanCaption ? { caption: cleanCaption } : {}),
    },
  };
}

function multipartMimeType(mimeType: string) {
  const clean = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (clean === 'audio/ogg') return 'audio/ogg';
  if (clean === 'audio/mp4') return 'audio/mp4';
  if (clean === 'audio/mpeg') return 'audio/mpeg';
  if (clean === 'audio/aac') return 'audio/aac';
  if (clean === 'audio/amr') return 'audio/amr';
  return clean || 'application/octet-stream';
}

async function uploadWhatsAppMediaFromBuffer(input: {
  config: WhatsAppConfig;
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}) {
  const endpoint = `${input.config.baseUrl}/${input.config.phoneNumberId}/media`;
  const form = new FormData();
  const mime = multipartMimeType(input.mimeType);
  const safeFileName = input.fileName || (mime === 'audio/mpeg' ? 'audio-whatsapp.mp3' : 'arquivo');
  // Usar Blob + filename força o multipart a sair com Content-Type correto.
  // Isso evita a Meta receber áudio gravado como application/octet-stream.
  const blob = new Blob([new Uint8Array(input.buffer)], { type: mime });
  form.set('messaging_product', 'whatsapp');
  form.set('file', blob, safeFileName);

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${input.config.token}` },
    body: form,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.id) {
    throw new Error(friendlyWhatsAppError(payload));
  }

  return String(payload.id);
}

async function sendWhatsAppMediaByUploadedId(input: {
  config: WhatsAppConfig;
  to: string;
  type: string;
  mediaId: string;
  caption?: string | null;
  fileName?: string | null;
  dispatch?: DispatchMetadata;
}) {
  const endpoint = `${input.config.baseUrl}/${input.config.phoneNumberId}/messages`;
  input.dispatch?.beforeDispatch?.();
  const response = await fetch(endpoint, {
    signal:input.dispatch?.signal,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.config.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: input.to,
      ...mediaPayloadById(input.type, input.mediaId, input.caption, input.fileName),
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if(response.status>=400&&response.status<500&&response.status!==408&&payload?.error)throw new MetaSendRejectedError(friendlyWhatsAppError(payload));
    throw new Error('Não foi possível confirmar a resposta da Meta. Confira o histórico antes de reenviar.');
  }

  return payload;
}

export async function sendWhatsAppMediaBuffer(input: {
  lawFirmId: string;
  to: string;
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  fileSize?: number | null;
  caption?: string | null;
  clientId?: string | null;
  sentBy?: string | null;
  storagePath?: string | null;
  mediaUrl?: string | null;
  dispatch?: DispatchMetadata;
}) {
  const config = await getWhatsAppConfig(input.lawFirmId);
  if (!config.configured) {
    throw new Error('WhatsApp API não configurado. Preencha Access Token e Phone Number ID em Integrações.');
  }

  const to = normalizeBrazilPhone(input.to);
  await assertWhatsappRecipientClient(input.lawFirmId,input.clientId,to);
  if (!to) throw new Error('Telefone/WhatsApp do cliente não informado.');

  const type = mediaTypeFromMime(String(input.mimeType || ''), String(input.fileName || ''));
  const mediaId = await uploadWhatsAppMediaFromBuffer({
    config,
    buffer: input.buffer,
    mimeType: input.mimeType,
    fileName: input.fileName || 'arquivo',
  });

  const payload = await sendWhatsAppMediaByUploadedId({
    config,
    to,
    type,
    mediaId,
    caption: input.caption,
    fileName: input.fileName,
    dispatch:input.dispatch,
  });

  const externalId = payload?.messages?.[0]?.id || null;
  if(!externalId)throw new Error('A Meta não confirmou o identificador da mensagem. Confira a conversa antes de reenviar.');
  const admin = createAdminSupabase();
  const conversation = await getOrCreateConversation({ lawFirmId: input.lawFirmId, clientId: input.clientId, phone: to });
  const body = String(input.caption || input.fileName || (type === 'audio' ? '[Áudio enviado]' : type === 'image' ? 'Imagem' : type === 'sticker' ? '[Figurinha]' : 'Documento')).trim();

  const { data: savedMessage, error: savedMessageError } = await admin.from('whatsapp_messages').insert({
    law_firm_id: input.lawFirmId,
    conversation_id: conversation.id,
    client_id: input.clientId || conversation.client_id || null,
    direction: 'outbound',
    message_type: type,
    body,
    external_id: externalId,
    status: payload?.messages?.[0]?.message_status==='held_for_quality_assessment'?'pending':'sent',
    sent_by: input.sentBy || null,
    raw_payload: { ...payload, advos_media_id: mediaId, advos_storage_path: input.storagePath || null },
    file_name: input.fileName || null,
    file_size: input.fileSize || null,
    mime_type: input.mimeType || null,
    media_url: null,
    storage_path: input.storagePath || null,
  }).select('*').single();

  if (savedMessageError) throw new Error(savedMessageError.message);

  await admin
    .from('whatsapp_conversations')
    .update({
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation.id)
    .eq('law_firm_id', input.lawFirmId);

  return { apiSent: true, payload, externalId, conversationId: conversation.id, type, message: savedMessage, mediaId };
}

export async function sendWhatsAppMedia(input: {
  lawFirmId: string;
  to: string;
  mediaUrl: string;
  mimeType?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  caption?: string | null;
  clientId?: string | null;
  sentBy?: string | null;
  storagePath?: string | null;
  dispatch?: DispatchMetadata;
}) {
  const config = await getWhatsAppConfig(input.lawFirmId);
  if (!config.configured) {
    throw new Error('WhatsApp API não configurado. Preencha Access Token e Phone Number ID em Integrações.');
  }

  const to = normalizeBrazilPhone(input.to);
  await assertWhatsappRecipientClient(input.lawFirmId,input.clientId,to);
  if (!to) throw new Error('Telefone/WhatsApp do cliente não informado.');

  const mediaUrl = String(input.mediaUrl || '').trim();
  if (!mediaUrl) throw new Error('Arquivo sem URL pública temporária para envio.');

  const type = mediaTypeFromMime(String(input.mimeType || ''), String(input.fileName || ''));
  const endpoint = `${config.baseUrl}/${config.phoneNumberId}/messages`;
  input.dispatch?.beforeDispatch?.();
  const response = await fetch(endpoint, {
    signal:input.dispatch?.signal,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      ...mediaPayload(type, mediaUrl, input.caption, input.fileName),
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if(response.status>=400&&response.status<500&&response.status!==408&&payload?.error)throw new MetaSendRejectedError(friendlyWhatsAppError(payload));
    throw new Error('Não foi possível confirmar a resposta da Meta. Confira o histórico antes de reenviar.');
  }

  const externalId = payload?.messages?.[0]?.id || null;
  if(!externalId)throw new Error('A Meta não confirmou o identificador da mensagem. Confira a conversa antes de reenviar.');
  const admin = createAdminSupabase();
  const conversation = await getOrCreateConversation({ lawFirmId: input.lawFirmId, clientId: input.clientId, phone: to });
  const body = String(input.caption || input.fileName || (type === 'image' ? 'Imagem' : type === 'sticker' ? '[Figurinha]' : 'Documento')).trim();

  const { data: savedMessage, error: savedMessageError } = await admin.from('whatsapp_messages').insert({
    law_firm_id: input.lawFirmId,
    conversation_id: conversation.id,
    client_id: input.clientId || conversation.client_id || null,
    direction: 'outbound',
    message_type: type,
    body,
    external_id: externalId,
    status: payload?.messages?.[0]?.message_status==='held_for_quality_assessment'?'pending':'sent',
    sent_by: input.sentBy || null,
    raw_payload: { ...payload, advos_storage_path: input.storagePath || null },
    file_name: input.fileName || null,
    file_size: input.fileSize || null,
    mime_type: input.mimeType || null,
    media_url: null,
    storage_path: input.storagePath || null,
  }).select('*').single();

  if (savedMessageError) throw new Error(savedMessageError.message);

  await admin
    .from('whatsapp_conversations')
    .update({
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation.id)
    .eq('law_firm_id', input.lawFirmId);

  return { apiSent: true, payload, externalId, conversationId: conversation.id, type, message: savedMessage };
}

export async function getOrCreateConversation(input: {
  lawFirmId: string;
  clientId?: string | null;
  phone: string;
  leadName?: string | null;
}) {
  const admin = createAdminSupabase();
  const phone = normalizeBrazilPhone(input.phone);
  if (!phone) throw new Error('Telefone/WhatsApp inválido.');
  await assertWhatsappRecipientClient(input.lawFirmId,input.clientId,phone);

  let existing: any = null;

  if (input.clientId) {
    const byClient = await admin
      .from('whatsapp_conversations')
      .select('*')
      .eq('law_firm_id', input.lawFirmId)
      .eq('client_id', input.clientId)
      .eq('phone',phone)
      .limit(1)
      .maybeSingle();
    existing = byClient.data;
  }

  if (!existing) {
    const byPhone = await admin
      .from('whatsapp_conversations')
      .select('*')
      .eq('law_firm_id', input.lawFirmId)
      .eq('phone', phone)
      .limit(1)
      .maybeSingle();
    existing = input.clientId&&byPhone.data?.client_id&&String(byPhone.data.client_id)!==String(input.clientId)?null:byPhone.data;
  }

  if (existing) {
    const patch: any = {};
    if (input.clientId && !existing.client_id) patch.client_id = input.clientId;
    if (input.leadName && !existing.lead_name) patch.lead_name = input.leadName;
    if (Object.keys(patch).length) {
      patch.updated_at = new Date().toISOString();
      const { data } = await admin
        .from('whatsapp_conversations')
        .update(patch)
        .eq('id', existing.id)
        .eq('law_firm_id', input.lawFirmId)
        .select('*')
        .single();
      return data || { ...existing, ...patch };
    }
    return existing;
  }

  const { data: preferences } = await admin
    .from('whatsapp_preferences')
    .select('default_department')
    .eq('law_firm_id', input.lawFirmId)
    .maybeSingle();

  const { data, error } = await admin
    .from('whatsapp_conversations')
    .insert({
      law_firm_id: input.lawFirmId,
      client_id: input.clientId || null,
      phone,
      lead_name: input.leadName || null,
      status: 'aberta',
      department: preferences?.default_department === 'financeiro_juridico' ? 'financeiro_juridico' : 'atendimento',
      last_message_at: new Date().toISOString(),
    })
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export function firstTextFromInboundMessage(message: any) {
  if (!message) return '';
  if (message.type === 'text') return message.text?.body || '';
  if (message.type === 'button') return message.button?.text || message.button?.payload || '';
  if (message.type === 'interactive') return message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || '[Mensagem interativa]';
  if (message.type === 'image') return message.image?.caption || '[Imagem recebida]';
  if (message.type === 'document') return message.document?.caption || message.document?.filename || '[Documento recebido]';
  if (message.type === 'audio') return '[Áudio recebido]';
  if (message.type === 'video') return message.video?.caption || '[Vídeo recebido]';
  if (message.type === 'sticker') return '[Figurinha recebida]';
  if (message.type === 'reaction') return message.reaction?.emoji || '[Reação recebida]';
  if (message.type === 'location') {
    const name = message.location?.name || '';
    const address = message.location?.address || '';
    const lat = message.location?.latitude;
    const lng = message.location?.longitude;
    return name || address || (lat != null && lng != null ? `Localização: ${lat}, ${lng}` : '[Localização recebida]');
  }
  if (message.type === 'call_permission_reply') return message.call_permission_reply?.response || '[Resposta de permissão de chamada]';
  return `[${message.type || 'Mensagem'} recebida]`;
}


export async function sendWhatsAppReaction(input: {
  lawFirmId: string;
  messageId: string;
  emoji: string;
  reactedBy?: string | null;
}) {
  const admin = createAdminSupabase();
  const { data: messageRow, error: messageError } = await admin
    .from('whatsapp_messages')
    .select('id,law_firm_id,conversation_id,external_id,client_id')
    .eq('law_firm_id', input.lawFirmId)
    .eq('id', input.messageId).is('deleted_at',null)
    .maybeSingle();

  if (messageError) throw new Error(messageError.message);
  if (!messageRow?.id) throw new Error('Mensagem não encontrada.');
  if (!messageRow.external_id) throw new Error('Essa mensagem ainda não tem ID externo da Meta para receber reação.');
  if(input.reactedBy){
    const {data:hidden,error:hideError}=await admin.from('whatsapp_message_user_hides').select('message_id').eq('law_firm_id',input.lawFirmId).eq('auth_user_id',input.reactedBy).eq('message_id',input.messageId).maybeSingle();
    if(hideError||hidden)throw new Error('Mensagem não encontrada.');
  }

  const { data: conversation, error: conversationError } = await admin
    .from('whatsapp_conversations')
    .select('id,phone')
    .eq('law_firm_id', input.lawFirmId)
    .eq('id', messageRow.conversation_id)
    .maybeSingle();

  if (conversationError) throw new Error(conversationError.message);

  const config = await getWhatsAppConfig(input.lawFirmId);
  if (!config.configured) throw new Error('WhatsApp API não configurado.');

  const to = normalizeBrazilPhone(conversation?.phone || '');
  if (!to) throw new Error('Telefone da conversa não encontrado.');

  const endpoint = `${config.baseUrl}/${config.phoneNumberId}/messages`;
  const emoji = String(input.emoji || '').trim();
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'reaction',
      reaction: {
        message_id: messageRow.external_id,
        emoji,
      },
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(friendlyWhatsAppError(payload));

  const { data, error } = await admin
    .from('whatsapp_messages')
    .update({
      reaction_emoji: emoji || null,
      reacted_at: emoji ? new Date().toISOString() : null,
      reaction_by: input.reactedBy || null,
    })
    .eq('law_firm_id', input.lawFirmId)
    .eq('id', messageRow.id)
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return { payload, message: data };
}

export async function sendWhatsAppStructured(input: {
  lawFirmId: string;
  to: string;
  kind: 'location' | 'poll' | 'event' | 'call_permission' | 'call_cta';
  data: Record<string, any>;
  clientId?: string | null;
  sentBy?: string | null;
}) {
  const config = await getWhatsAppConfig(input.lawFirmId);
  if (!config.configured) throw new Error('WhatsApp API não configurado.');

  const to = normalizeBrazilPhone(input.to);
  await assertWhatsappRecipientClient(input.lawFirmId,input.clientId,to);
  if (!to) throw new Error('Telefone/WhatsApp do cliente não informado.');

  const endpoint = `${config.baseUrl}/${config.phoneNumberId}/messages`;
  const kind = input.kind;
  const data = input.data || {};
  let requestBody: any;
  let body = '';
  let messageType = kind;

  if (kind === 'location') {
    const latitude = Number(data.latitude);
    const longitude = Number(data.longitude);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) throw new Error('Latitude inválida.');
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new Error('Longitude inválida.');
    const location: any = { latitude, longitude };
    if (String(data.name || '').trim()) location.name = String(data.name).trim().slice(0, 1000);
    if (String(data.address || '').trim()) location.address = String(data.address).trim().slice(0, 1000);
    body = location.name || location.address || `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
    requestBody = { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'location', location };
  } else if (kind === 'poll') {
    const question = String(data.question || '').trim();
    const options = Array.isArray(data.options) ? data.options.map((v: any) => String(v || '').trim()).filter(Boolean).slice(0, 3) : [];
    if (!question) throw new Error('Digite a pergunta da enquete.');
    if (options.length < 2) throw new Error('A enquete precisa de pelo menos duas opções.');
    const pollId = String(data.pollId || `poll-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    body = question;
    requestBody = {
      messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: question.slice(0, 1024) },
        footer: { text: 'Enquete • escolha uma opção' },
        action: {
          buttons: options.map((title: string, index: number) => ({
            type: 'reply',
            reply: { id: `${pollId}:${index}`.slice(0, 256), title: title.slice(0, 20) },
          })),
        },
      },
    };
    data.pollId = pollId;
    data.options = options;
  } else if (kind === 'event') {
    const title = String(data.title || '').trim();
    const date = String(data.date || '').trim();
    const time = String(data.time || '').trim();
    const place = String(data.location || '').trim();
    const notes = String(data.notes || '').trim();
    if (!title) throw new Error('Digite o nome do evento.');
    if (!date) throw new Error('Escolha a data do evento.');
    const eventId = String(data.eventId || `event-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    const lines = [`📅 ${title}`, `Data: ${date}${time ? ` às ${time}` : ''}`];
    if (place) lines.push(`Local: ${place}`);
    if (notes) lines.push(notes);
    body = lines.join('\n');
    requestBody = {
      messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body.slice(0, 1024) },
        footer: { text: 'Evento' },
        action: {
          buttons: [
            { type: 'reply', reply: { id: `${eventId}:confirmar`, title: 'Confirmar' } },
            { type: 'reply', reply: { id: `${eventId}:talvez`, title: 'Talvez' } },
            { type: 'reply', reply: { id: `${eventId}:nao`, title: 'Não posso' } },
          ],
        },
      },
    };
    data.eventId = eventId;
  } else if (kind === 'call_permission') {
    body = String(data.body || 'Podemos ligar para você pelo WhatsApp para tratar deste atendimento?').trim().slice(0, 1024);
    requestBody = {
      messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'interactive',
      interactive: {
        type: 'call_permission_request',
        action: { name: 'call_permission_request' },
        body: { text: body },
      },
    };
  } else if (kind === 'call_cta') {
    body = String(data.body || 'Se preferir, você pode ligar para o escritório pelo WhatsApp.').trim().slice(0, 1024);
    requestBody = {
      messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'interactive',
      interactive: {
        type: 'voice_call',
        body: { text: body },
        action: {
          name: 'voice_call',
          parameters: {
            display_text: String(data.displayText || 'Ligar no WhatsApp').slice(0, 20),
            ttl_minutes: Math.max(1, Math.min(10080, Number(data.ttlMinutes || 100))),
          },
        },
      },
    };
  } else {
    throw new Error('Tipo de mensagem especial não suportado.');
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(friendlyWhatsAppError(payload));

  const externalId = payload?.messages?.[0]?.id || null;
  if(!externalId)throw new Error('A Meta não confirmou o identificador da mensagem. Confira a conversa antes de reenviar.');
  const admin = createAdminSupabase();
  const conversation = await getOrCreateConversation({ lawFirmId: input.lawFirmId, clientId: input.clientId, phone: to });
  const saved = await admin.from('whatsapp_messages').insert({
    law_firm_id: input.lawFirmId,
    conversation_id: conversation.id,
    client_id: input.clientId || conversation.client_id || null,
    direction: 'outbound',
    message_type: messageType,
    body,
    external_id: externalId,
    status: payload?.messages?.[0]?.message_status==='held_for_quality_assessment'?'pending':'sent',
    sent_by: input.sentBy || null,
    raw_payload: { meta_response: payload, advos: { kind, ...data }, meta_request: requestBody },
  }).select('*').single();
  if (saved.error) throw new Error(saved.error.message);

  await admin.from('whatsapp_conversations').update({ last_message_at: nowIso(), updated_at: nowIso() })
    .eq('id', conversation.id).eq('law_firm_id', input.lawFirmId);

  return { apiSent: true, payload, externalId, conversationId: conversation.id, message: saved.data };
}

