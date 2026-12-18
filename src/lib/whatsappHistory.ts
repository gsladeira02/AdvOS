import { enrichMessagesWithSenderProfiles } from './whatsappConversations';

export const WHATSAPP_HISTORY_PAGE_SIZE = 80;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseHistoryCursor(cursor: string) {
  if (!cursor) return null;
  const [date, id, extra] = cursor.split('|');
  if (extra !== undefined || !uuid.test(id || '') || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(date) || !Number.isFinite(Date.parse(date))) throw new Error('Cursor de mensagens inválido.');
  return { date, id };
}

// PostgREST receives the pattern as a parameter, not as a filter expression.
// Escape SQL LIKE wildcards so a search for "%" doesn't return every message.
export function historySearchPattern(query: string) {
  return '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
}

export async function loadWhatsappHistory(admin: any, lawFirmId: string, userId: string, conversationId: string, cursor = '', search = '', gallery = '') {
  const before = parseHistoryCursor(cursor);
  let query = admin.from('whatsapp_messages').select('*')
    .eq('law_firm_id', lawFirmId).eq('conversation_id', conversationId).is('deleted_at', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false })
    .limit(WHATSAPP_HISTORY_PAGE_SIZE + 1);
  if (before) query = query.or(`created_at.lt.${before.date},and(created_at.eq.${before.date},id.lt.${before.id})`);
  if (search) query = query.ilike('body', historySearchPattern(search));
  if(gallery==='documents')query=query.eq('message_type','document');
  else if(gallery==='media')query=query.in('message_type',['image','video','audio','sticker']);
  else if(gallery==='links')query=query.ilike('body','%http%');
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data || []).slice(0, WHATSAPP_HISTORY_PAGE_SIZE);
  const last = rows[rows.length - 1];
  const nextCursor = data?.length > WHATSAPP_HISTORY_PAGE_SIZE && last ? `${last.created_at}|${last.id}` : null;
  const ids = rows.map((row: any) => row.id);
  const { data: hides, error: hideError } = ids.length
    ? await admin.from('whatsapp_message_user_hides').select('message_id').eq('law_firm_id', lawFirmId).eq('auth_user_id', userId).in('message_id', ids)
    : {data: [], error: null};
  if (hideError) throw hideError;
  const hiddenIds = new Set((hides || []).map((row: any) => String(row.message_id)));
  const messages = rows.filter((row: any) => !hiddenIds.has(String(row.id))).reverse();
  return { messages: await enrichMessagesWithSenderProfiles(admin, lawFirmId, messages), nextCursor, excludedMessageIds: Array.from(hiddenIds) };
}
