/** Only label inbound messages when Meta explicitly identifies forwarding. */
export function receivedForwardingLabel(message?: unknown): string | null {
  if (!message || typeof message !== 'object') return null;
  const { direction, raw_payload } = message as Record<string, unknown>;
  if (direction !== 'inbound' || !raw_payload || typeof raw_payload !== 'object') return null;
  const context = (raw_payload as Record<string, unknown>).context;
  if (!context || typeof context !== 'object') return null;
  const { frequently_forwarded, forwarded } = context as Record<string, unknown>;
  if (frequently_forwarded === true) return 'Encaminhada muitas vezes';
  if (forwarded === true) return 'Encaminhada';
  return null;
}
