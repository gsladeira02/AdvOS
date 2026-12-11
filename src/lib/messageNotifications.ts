export type MessageSendOrigin = 'cobrancas' | 'whatsapp' | 'outros';

/** Centraliza a regra de exibição: somente a origem Cobranças recebe confirmação visual. */
export function messageSentNotification(origin: MessageSendOrigin, clientName?: string | null): string | null {
  if (origin !== 'cobrancas') return null;
  const name = String(clientName || '').trim() || 'cliente';
  return `Mensagem enviada para ${name}`;
}
