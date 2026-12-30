'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';

export type WhatsappImagePreview = { src: string; downloadUrl: string; name: string };

export function WhatsappImageViewer({ preview, onClose }: { preview: WhatsappImagePreview; onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus({ preventScroll: true });
    function keyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
      } else if (event.key === 'Tab') {
        const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') || []);
        const first = controls[0], last = controls[controls.length - 1];
        if (first && last && (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    }
    document.addEventListener('keydown', keyDown);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', keyDown);
      trigger?.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Visualizar imagem" className="whatsapp-image-viewer" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <header className="whatsapp-image-viewer-header">
        <button ref={closeButton} type="button" aria-label="Fechar imagem" onClick={onClose}><X size={22}/></button>
        <span title={preview.name}>{preview.name}</span>
        {preview.downloadUrl && <a href={preview.downloadUrl} download aria-label="Salvar imagem" title="Salvar imagem"><Download size={20}/></a>}
      </header>
      <div className="whatsapp-image-viewer-content" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
        {failed ? <div className="whatsapp-image-viewer-status" role="alert"><p>Não foi possível carregar a imagem.</p><button type="button" onClick={() => { setFailed(false); setLoaded(false); setAttempt(value => value + 1); }}>Tentar novamente</button></div>
          : <>{!loaded && <p role="status" className="whatsapp-image-viewer-loading">Carregando imagem…</p>}<img key={attempt} src={preview.src} alt={preview.name} onLoad={() => setLoaded(true)} onError={() => { setFailed(true); setLoaded(false); }} /></>}
      </div>
    </div>, document.body
  );
}
