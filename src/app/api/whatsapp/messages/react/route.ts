import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { sendWhatsAppReaction } from '@/lib/whatsappApi';
import { readJsonBody, SecurityError, publicErrorMessage } from '@/lib/security';

function str(value: any) {
  return String(value || '').trim();
}

export async function POST(req: Request) {
  try {
    const { session, profile } = await getCurrentProfile();
    const body = await readJsonBody(req, 32768);
    const messageId = str(body.messageId);
    const emoji = str(body.emoji);
    if (!messageId) throw new Error('Mensagem não informada.');

    const result = await sendWhatsAppReaction({
      lawFirmId: profile.law_firm_id,
      messageId,
      emoji,
      reactedBy: session.user.id,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error: any) {
    const status = error instanceof SecurityError ? error.status : 400;
    return NextResponse.json({ ok: false, error: publicErrorMessage(error, 'Erro ao reagir mensagem.') }, { status });
  }
}
