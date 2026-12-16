import { NextResponse } from 'next/server';
import { getCurrentProfile, isAdminRole } from '@/lib/current';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getWhatsAppConfig } from '@/lib/whatsappApi';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

function slugify(value: string) {
  return String(value || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'modelo_meta';
}

function bodyFromComponents(components: any[] = []) {
  const body = components.find((item) => String(item?.type || '').toUpperCase() === 'BODY');
  return String(body?.text || '').trim();
}

function categoryFor(name: string, category: string) {
  const normalized = slugify(name);
  if (/cobranca|pagamento|vencimento|fatura|parcela/.test(normalized)) return 'cobranca';
  if (/contrato/.test(normalized)) return 'contrato';
  if (/assinatura/.test(normalized)) return 'assinatura';
  if (/documento/.test(normalized)) return 'documentos';
  if (String(category).toUpperCase() === 'UTILITY') return 'atendimento';
  return 'geral';
}

async function fetchMetaTemplates(config: any) {
  if (!config.configured || !config.wabaId) {
    throw new Error('Integração WhatsApp incompleta. Confira Access Token, Phone Number ID e WABA ID em Integrações.');
  }

  const fields = 'name,status,category,language,components';
  let next: string | null = `${config.baseUrl}/${config.wabaId}/message_templates?fields=${fields}&limit=100`;
  const templates: any[] = [];
  let pages = 0;

  while (next && pages < 20) {
    const url = new URL(next);
    if (url.hostname !== 'graph.facebook.com' || !url.pathname.includes('/message_templates')) {
      throw new Error('A Meta retornou uma paginação inválida.');
    }
    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${config.token}` },
      cache: 'no-store',
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = payload?.error?.error_user_msg || payload?.error?.message || 'Falha ao consultar os modelos na Meta.';
      throw new Error(detail);
    }
    templates.push(...(Array.isArray(payload?.data) ? payload.data : []));
    next = payload?.paging?.next || null;
    pages += 1;
  }

  if (next) throw new Error('A Meta retornou muitos modelos. Tente novamente para concluir a sincronização.');
  return templates;
}

export async function POST() {
  try {
    const { profile } = await getCurrentProfile();
    if (!isAdminRole(profile.role)) {
      return NextResponse.json({ ok: false, error: 'Apenas administradores podem sincronizar modelos.' }, { status: 403 });
    }

    const config = await getWhatsAppConfig(profile.law_firm_id);
    const metaTemplates = await fetchMetaTemplates(config);
    const admin = createAdminSupabase();
    let imported = 0;
    let updated = 0;
    let ignored = 0;

    for (const meta of metaTemplates) {
      const metaName = String(meta?.name || '').trim().toLowerCase();
      const language = String(meta?.language || 'pt_BR').trim() || 'pt_BR';
      if (!metaName) { ignored += 1; continue; }

      const { data: existing, error: lookupError } = await admin
        .from('message_templates')
        .select('id,slug,shortcut,body,category')
        .eq('law_firm_id', profile.law_firm_id)
        .eq('meta_template_name', metaName)
        .eq('meta_template_language', language)
        .maybeSingle();
      if (lookupError) throw new Error(lookupError.message);

      const displayName = metaName.replace(/_/g, ' ').replace(/\\b\\w/g, (letter: string) => letter.toUpperCase());
      const extractedBody = bodyFromComponents(Array.isArray(meta?.components) ? meta.components : []);
      const body = extractedBody || `Modelo oficial da Meta: ${displayName}. Consulte os componentes no Gerenciador do WhatsApp.`;
      const status = String(meta?.status || 'UNKNOWN').toUpperCase();
      const payload = {
        law_firm_id: profile.law_firm_id,
        name: displayName,
        slug: existing?.slug || `${slugify(metaName)}_${slugify(language)}`,
        shortcut: existing?.shortcut || `/${slugify(metaName)}`,
        category: categoryFor(metaName, String(meta?.category || '')),
        body,
        active: status === 'APPROVED',
        meta_template_name: metaName,
        meta_template_language: language,
        meta_template_status: status,
        updated_at: new Date().toISOString(),
      };

      if (existing?.id) {
        const { error } = await admin.from('message_templates').update(payload)
          .eq('id', existing.id).eq('law_firm_id', profile.law_firm_id);
        if (error) throw new Error(error.message);
        updated += 1;
      } else {
        const { error } = await admin.from('message_templates').insert(payload);
        if (error) throw new Error(error.message);
        imported += 1;
      }
    }

    return NextResponse.json({ ok: true, imported, updated, ignored, total: metaTemplates.length });
  } catch (error: any) {
    console.error('Erro ao sincronizar modelos da Meta:', error);
    return NextResponse.json({ ok: false, error: error?.message || 'Erro ao sincronizar modelos da Meta.' }, { status: 400 });
  }
}
