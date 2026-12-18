import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { sendWhatsAppTemplate, sendWhatsAppText } from '@/lib/whatsappApi';
import { readJsonBody, SecurityError, enforceRateLimit, publicErrorMessage } from '@/lib/security';
import { createAdminSupabase } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

function str(value: any) {
  return String(value || '').trim();
}

function arrayOfStrings(value: any) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? '').trim());
}

function isCustomerCareWindowError(message: string) {
  const normalized = String(message || '').toLowerCase();
  return normalized.includes('24h')
    || normalized.includes('24 hours')
    || normalized.includes('24 horas')
    || normalized.includes('customer last replied')
    || normalized.includes('janela de atendimento');
}

export async function POST(req: Request) {
  try {
    const { session, profile } = await getCurrentProfile();
    const admin = createAdminSupabase();
    await enforceRateLimit(admin, `user:${session.user.id}:whatsapp-send`, 90, 60);
    const body = await readJsonBody(req, 131072);

    const phone = str(body.phone || body.to);
    const message = str(body.message);
    const replyToId = str(body.replyToId) || null;
    const clientId = str(body.client_id || body.clientId) || null;
    const templateName = str(body.template_name || body.templateName || body.meta_template_name || body.metaTemplateName);
    const templateLanguage = str(body.template_language || body.templateLanguage || body.meta_template_language || body.metaTemplateLanguage) || 'pt_BR';
    const templateParameters = arrayOfStrings(body.template_parameters || body.templateParameters || body.parameters);
    const forceTemplate = Boolean(body.force_template || body.forceTemplate || body.mode === 'template');

    if (replyToId && (forceTemplate || (templateName && !message))) throw new SecurityError('Respostas citadas estão disponíveis para mensagens de texto na janela de atendimento.', 400);
    if (forceTemplate || (templateName && !message)) {
      const result = await sendWhatsAppTemplate({
        lawFirmId: profile.law_firm_id,
        to: phone,
        templateName,
        language: templateLanguage,
        parameters: templateParameters,
        validateApproved: true,
        renderedBody: message,
        clientId,
        sentBy: session.user.id,
      });
      return NextResponse.json({ ok: true, sent_as: 'template', ...result });
    }

    try {
      const result = await sendWhatsAppText({
        lawFirmId: profile.law_firm_id,
        to: phone,
        message,
        clientId,
        sentBy: session.user.id,
        replyToId,
      });
      return NextResponse.json({ ok: true, sent_as: 'text', ...result });
    } catch (error: any) {
      const textError = error?.message || 'Erro ao enviar WhatsApp.';
      if (!replyToId && templateName && isCustomerCareWindowError(textError)) {
        const result = await sendWhatsAppTemplate({
          lawFirmId: profile.law_firm_id,
          to: phone,
          templateName,
          language: templateLanguage,
          parameters: templateParameters,
        validateApproved: true,
          renderedBody: message,
          clientId,
          sentBy: session.user.id,
        });
        return NextResponse.json({ ok: true, sent_as: 'template', fallback_from_text: true, ...result });
      }
      throw error;
    }
  } catch (error: any) {
    const status = error instanceof SecurityError ? error.status : 400;
    console.error('Erro no envio WhatsApp:', error);
    return NextResponse.json({ ok: false, error: publicErrorMessage(error, 'Erro ao enviar WhatsApp.') }, { status });
  }
}
