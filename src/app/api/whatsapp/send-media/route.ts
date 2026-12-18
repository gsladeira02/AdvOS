import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { normalizeBrazilPhone } from '@/lib/whatsapp';
import { sendWhatsAppMedia, sendWhatsAppMediaBuffer, MetaSendRejectedError } from '@/lib/whatsappApi';
import { assertContentLength, SecurityError, enforceRateLimit, publicErrorMessage } from '@/lib/security';
import { createHash,randomUUID } from 'node:crypto';
import { reserveWhatsappRequest,finishWhatsappRequest,SendRequestConflict,type RequestReservation } from '@/lib/whatsappRequestLedger';
import { optimizeStoredDocument } from '@/lib/documentOptimization';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

function str(value: any) {
  return String(value || '').trim();
}

function safeName(name: string) {
  return String(name || 'arquivo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'arquivo';
}

function baseMime(value?: string | null) {
  return String(value || '').split(';')[0].trim().toLowerCase();
}

function hasMp3Signature(buffer: Buffer) {
  if (!buffer || buffer.length < 3) return false;
  // ID3 tag no início do arquivo ou sync word de frame MPEG.
  if (buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33) return true;
  return buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0;
}

function normalizeMp3FileName(fileName: string) {
  const base = safeName(fileName || `audio-whatsapp-${Date.now()}.mp3`).replace(/\.[^.]+$/, '') || 'audio-whatsapp';
  return `${base}.mp3`;
}

function acceptedWhatsAppAudioMime(mimeType?: string | null, fileName = '') {
  const mime = baseMime(mimeType);
  const name = String(fileName || '').toLowerCase();

  if (mime === 'audio/ogg') return true;
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') return true;
  if (mime === 'audio/amr') return true;
  if (mime === 'audio/mp4' || mime === 'audio/aac') return true;

  return /\.(ogg|opus|mp3|mpeg|amr|m4a|mp4|aac)$/i.test(name);
}

function looksLikeAudioFile(file: File, forceRecorded = false) {
  const mime = baseMime(file.type);
  const name = String(file.name || '').toLowerCase();
  if (forceRecorded || name.startsWith('audio-whatsapp-')) return true;
  if (mime.startsWith('audio/')) return true;
  return /\.(webm|ogg|opus|m4a|mp3|aac|amr|wav)$/i.test(name);
}

async function normalizeFileForWhatsApp(file: File, forceRecordedAudio = false) {
  const buffer = Buffer.from(await file.arrayBuffer());
  let fileName = safeName(file.name || 'arquivo');
  let mimeType = file.type || 'application/octet-stream';
  let converted = false;

  const looksAudio = looksLikeAudioFile(file, forceRecordedAudio);

  if (looksAudio) {
    const cleanMime = baseMime(mimeType);

    if (forceRecordedAudio) {
      // Áudio gravado pelo navegador sempre deve chegar aqui como MP3 REAL.
      // Nunca encaminhar audio/webm/audio/mp4 gravado para a Meta, pois ela costuma detectar
      // esses blobs como application/octet-stream e rejeitar o envio.
      if (!hasMp3Signature(buffer)) {
        throw new Error('O áudio gravado ainda não chegou como MP3 real. Atualize a página com Ctrl+F5, grave novamente e aguarde aparecer “Áudio pronto em MP3” antes de enviar.');
      }
      mimeType = 'audio/mpeg';
      fileName = normalizeMp3FileName(fileName);
    } else {
      const isWebm = cleanMime === 'audio/webm' || cleanMime === 'video/webm' || fileName.toLowerCase().endsWith('.webm');
      const isWav = cleanMime === 'audio/wav' || cleanMime === 'audio/x-wav' || fileName.toLowerCase().endsWith('.wav');
      const isOctet = cleanMime === 'application/octet-stream';

      if (!acceptedWhatsAppAudioMime(mimeType, fileName) || isWebm || isWav || isOctet) {
        throw new Error('Formato de áudio não aceito pela Meta. Envie MP3, M4A/MP4, OGG/OPUS, AAC ou AMR. Para gravação pelo microfone, grave novamente no AdvOS atualizado e aguarde o MP3 ficar pronto.');
      }

      if (cleanMime === 'audio/mp3') mimeType = 'audio/mpeg';
      if (!/\.(ogg|opus|mp3|mpeg|amr|m4a|mp4|aac)$/i.test(fileName)) {
        const extension = baseMime(mimeType).includes('mpeg') ? 'mp3'
          : baseMime(mimeType).includes('ogg') ? 'ogg'
          : baseMime(mimeType).includes('amr') ? 'amr'
          : baseMime(mimeType).includes('aac') ? 'aac'
          : 'm4a';
        fileName = `${fileName.replace(/\.[^.]+$/, '') || 'audio-whatsapp'}.${extension}`;
      }
    }
  }

  if (!looksAudio) {
    const processed = await optimizeStoredDocument({ buffer, fileName, mimeType, convertToPdf: false });
    return {
      buffer: processed.buffer,
      fileName: processed.fileName,
      mimeType: processed.mimeType,
      converted: processed.optimized,
      size: processed.storedBytes,
    };
  }

  return {
    buffer,
    fileName,
    mimeType,
    converted,
    size: buffer.length,
  };
}

export async function POST(req: Request) {
  let reservation:RequestReservation|null=null;let dispatched=false;
  try {
    const { session, profile } = await getCurrentProfile();
    assertContentLength(req, 18 * 1024 * 1024);
    const form = await req.formData();
    const file = form.get('file');
    const phone = normalizeBrazilPhone(str(form.get('phone') || form.get('to')));
    const clientId = str(form.get('client_id') || form.get('clientId')) || null;
    const caption = str(form.get('caption'));
    const recordedAudio = ['1', 'true', 'yes', 'sim'].includes(str(form.get('recorded_audio') || form.get('recordedAudio')).toLowerCase());

    if (!phone) throw new Error('Telefone/WhatsApp do cliente não informado.');
    if (!(file instanceof File)) throw new Error('Selecione um arquivo para enviar.');
    if (!file.size) throw new Error('Arquivo vazio.');

    const normalized = await normalizeFileForWhatsApp(file, recordedAudio);
    const isSticker = String(normalized.mimeType || '').toLowerCase() === 'image/webp' || String(normalized.fileName || '').toLowerCase().endsWith('.webp');
    const isAudio = String(normalized.mimeType || '').toLowerCase().startsWith('audio/');
    const maxSize = isSticker ? 500 * 1024 : isAudio ? 16 * 1024 * 1024 : 15 * 1024 * 1024;
    if (normalized.size > maxSize) {
      throw new Error(isSticker ? 'Figurinha muito grande. Envie .webp de até 500 KB.' : isAudio ? 'Áudio muito grande. Envie áudio de até 16 MB.' : 'Arquivo muito grande. Envie arquivos de até 15 MB nesta versão.');
    }

    const admin = createAdminSupabase();
    await enforceRateLimit(admin, `user:${session.user.id}:whatsapp-media`, 30, 60);
    const reserved=await reserveWhatsappRequest(admin,profile.law_firm_id,session.user.id,str(form.get('requestId')),['media',phone,clientId,caption,recordedAudio,file.name,file.type,createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex')]);
    if(reserved.replay)return NextResponse.json(reserved.replay);
    reservation=reserved.reservation;
    const dispatch={beforeDispatch:()=>{dispatched=true;},signal:AbortSignal.timeout(25000)};
    const originalName = safeName(normalized.fileName || 'arquivo');
    const storagePath = `${profile.law_firm_id}/whatsapp/${randomUUID()}-${originalName}`;

    const upload = await admin.storage.from('documents').upload(storagePath, normalized.buffer, {
      contentType: normalized.mimeType || 'application/octet-stream',
      upsert: false,
    });
    if (upload.error) throw new Error(upload.error.message);

    const signed = await admin.storage.from('documents').createSignedUrl(storagePath, 60 * 15);
    if (signed.error || !signed.data?.signedUrl) {
      await admin.storage.from('documents').remove([storagePath]).catch(() => null);
      throw new Error(signed.error?.message || 'Não foi possível gerar link temporário do arquivo.');
    }

    try {
      const isAudioMessage = String(normalized.mimeType || '').toLowerCase().startsWith('audio/');
      const result = isAudioMessage
        ? await sendWhatsAppMediaBuffer({
            lawFirmId: profile.law_firm_id,
            to: phone,
            buffer: normalized.buffer,
            mimeType: normalized.mimeType || 'application/octet-stream',
            fileName: normalized.fileName || originalName,
            fileSize: normalized.size,
            caption,
            clientId,
            sentBy: session.user.id,
            storagePath,
            dispatch,
            mediaUrl: signed.data.signedUrl,
          })
        : await sendWhatsAppMedia({
            lawFirmId: profile.law_firm_id,
            to: phone,
            mediaUrl: signed.data.signedUrl,
            mimeType: normalized.mimeType || 'application/octet-stream',
            fileName: normalized.fileName || originalName,
            fileSize: normalized.size,
            caption,
            clientId,
            sentBy: session.user.id,
            storagePath,
            dispatch,
          });

      await finishWhatsappRequest(reservation,'accepted',result);
      return NextResponse.json({ ok: true, converted: normalized.converted, uploaded_by_id: isAudioMessage, ...result }, {
        headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
      });
    } catch (error) {
      if(!dispatched||error instanceof MetaSendRejectedError)await admin.storage.from('documents').remove([storagePath]).catch(() => null);
      throw error;
    }
  } catch (error: any) {
    const status = error instanceof SecurityError ? error.status : 400;
    console.error('Erro no envio de mídia WhatsApp:', error);
    const retryAllowed=error instanceof SendRequestConflict?error.retryAllowed:!dispatched||error instanceof MetaSendRejectedError;
    await finishWhatsappRequest(reservation,retryAllowed?'rejected':'uncertain');
    return NextResponse.json({ ok: false,retryAllowed, error: retryAllowed||error instanceof SendRequestConflict?publicErrorMessage(error, 'Erro ao enviar arquivo pelo WhatsApp.'):'Não foi possível confirmar o envio. Confira o histórico antes de reenviar.' }, { status });
  }
}

