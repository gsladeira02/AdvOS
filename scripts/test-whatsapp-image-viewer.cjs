const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const thread = fs.readFileSync('src/components/WhatsappThread.tsx', 'utf8');
const viewer = fs.readFileSync('src/components/WhatsappImageViewer.tsx', 'utf8');
const mediaRoute = fs.readFileSync('src/app/api/whatsapp/media/[messageId]/route.ts', 'utf8');

test('photo thumbnail opens the authenticated inline URL and keeps saving separate', () => {
  assert.match(thread, /type="button" className="whatsapp-image-open" aria-label="Abrir imagem"/);
  assert.match(thread, /setImagePreview\(\{ src: mediaUrl, downloadUrl,/);
  assert.match(thread, /forwardSelectionMode \? thumbnail : <button/);
  assert.match(thread, /imagePreview && <WhatsappImageViewer/);
  assert.match(thread, /\[threadIdentity\]\);/);
  assert.match(mediaRoute, /!download && canRenderInline\(contentType\) \? 'inline' : 'attachment'/);
  assert.match(thread, /return display\.startsWith\('\/api\/'\) \? \x60\$\{display\}\?download=1\x60 : display/);
});

test('explicit WebP images are photos and explicit stickers stay stickers', () => {
  const mediaKind = thread.slice(thread.indexOf('function mediaKind('), thread.indexOf('function mediaDisplayUrl('));
  const compiled = ts.transpileModule(mediaKind, {compilerOptions:{target:ts.ScriptTarget.ES2021}}).outputText;
  const kind = new Function(compiled+';return mediaKind;')();
  assert.equal(kind({message_type:'image',mime_type:'image/webp'}),'image');
  assert.equal(kind({message_type:'sticker',mime_type:'image/webp'}),'sticker');
  assert.equal(kind({file_name:'photo.webp'}),'image');
  assert.equal(kind({message_type:'document',mime_type:'application/pdf',file_name:'doc.pdf'}),'document');
});

test('viewer uses the inline URL for rendering and the download URL only for the save action', () => {
  assert.match(viewer, /<img key=\{attempt\} src=\{preview.src\}/);
  assert.match(viewer, /href=\{preview.downloadUrl\} download aria-label="Salvar imagem"/);
  assert.match(viewer, /aria-label="Fechar imagem" onClick=\{onClose\}/);
  assert.match(viewer, /event.key === 'Escape'/);
  assert.match(viewer, /createPortal\(/);
  assert.match(viewer, /document.body\s*\)/);
  assert.match(viewer, /Tentar novamente/);
});
