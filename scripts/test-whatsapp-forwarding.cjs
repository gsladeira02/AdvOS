const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { receivedForwardingLabel } = require('../src/lib/whatsappForwarding.ts');

const inbound = (context, message_type = 'text') => ({
  direction: 'inbound', message_type, raw_payload: { context },
});

test('forwarded messages display a label regardless of media type', () => {
  for (const type of ['text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts']) {
    assert.equal(receivedForwardingLabel(inbound({ forwarded: true }, type)), 'Encaminhada');
  }
});

test('frequently forwarded has precedence and also works without forwarded', () => {
  assert.equal(receivedForwardingLabel(inbound({ forwarded: true, frequently_forwarded: true })), 'Encaminhada muitas vezes');
  assert.equal(receivedForwardingLabel(inbound({ frequently_forwarded: true })), 'Encaminhada muitas vezes');
});

test('normal, quoted, outbound, missing or malformed context is not mislabeled', () => {
  for (const message of [
    undefined, null, 'message', { direction: 'inbound' }, inbound(null), inbound({}),
    inbound('context'), { direction: 'inbound', raw_payload: 'invalid' },
    inbound({ id: 'wamid.original', from: '5511999999999' }),
    inbound({ forwarded: false, frequently_forwarded: false }),
    inbound({ forwarded: 'true', frequently_forwarded: 1 }),
    { ...inbound({ forwarded: true }), direction: 'outbound' },
  ]) assert.equal(receivedForwardingLabel(message), null);
});

test('a reply with an explicit forwarding flag still displays a label', () => {
  assert.equal(receivedForwardingLabel(inbound({ id: 'wamid.original', forwarded: true })), 'Encaminhada');
});

test('the webhook retains Meta metadata and the thread renders forwarding before any message body', () => {
  const webhook = fs.readFileSync('src/app/api/webhooks/whatsapp/route.ts', 'utf8');
  const thread = fs.readFileSync('src/components/WhatsappThread.tsx', 'utf8');
  assert.match(webhook, /raw_payload: message,/);
  assert.match(thread, /const forwardingLabel = receivedForwardingLabel\(message\);/);
  assert.match(thread, /\{forwardingLabel && [^\n]+\}\s*\{renderMessageBody\(message\)\}/);
  assert.match(thread, /\['Encaminhamento',receivedForwardingLabel\(infoMessage\)\]/);
});
