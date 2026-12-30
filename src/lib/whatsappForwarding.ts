/** Only label inbound messages when Meta explicitly identifies forwarding. */
export function receivedForwardingLabel(message?: {
  direction?: unknown;
  raw_payload?: {
    context?: {
      forwarded?: unknown;
      frequently_forwarded?: unknown;
    } | null;
  } | null;
} | null): string | null {
  if (message?.direction !== 'inbound') return null;
  const context = message.raw_payload?.context;
  if (context?.frequently_forwarded === true) return 'Encaminhada muitas vezes';
  if (context?.forwarded === true) return 'Encaminhada';
  return null;
}
