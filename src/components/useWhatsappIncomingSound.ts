'use client';

import { useEffect, useRef, useState } from 'react';
import { nextIncomingSoundEvents, playIncomingChime } from '@/lib/whatsappIncomingSound';

const preferenceKey = 'advos-whatsapp-incoming-sound';
const eventsKey = 'advos-whatsapp-sound-played:';

export function useWhatsappIncomingSound(active: boolean) {
  const [enabled, setEnabled] = useState(true);
  const enabledRef = useRef(true);
  const audioRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!active) return;
    const restore = () => {
      try {
        const value = localStorage.getItem(preferenceKey) !== 'off';
        enabledRef.current = value;
        setEnabled(value);
      } catch {}
    };
    restore();
    const onStorage = (event: StorageEvent) => { if (event.key === preferenceKey) restore(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [active]);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let busy = false;
    let scope = '';
    let seen: Set<string> | null = null;
    const docs = new Map<Document, () => void>();

    // Browser autoplay restrictions require a real gesture on the desktop or
    // an embedded ADV-OS window. Unlock without making a sound.
    const unlock = (event: Event) => {
      if (!event.isTrusted || !enabledRef.current || stopped) return;
      try {
        const Constructor = window.AudioContext || (window as any).webkitAudioContext;
        if (!Constructor) return;
        const context: AudioContext = audioRef.current || new Constructor();
        audioRef.current = context;
        if (context.state !== 'running') void context.resume().catch(() => {});
      } catch {}
    };
    const attach = (doc: Document | null) => {
      if (!doc || docs.has(doc)) return;
      const detach = () => {
        doc.removeEventListener('pointerdown', unlock, true);
        doc.removeEventListener('pointerup', unlock, true);
        doc.removeEventListener('touchend', unlock, true);
        doc.removeEventListener('keydown', unlock, true);
        doc.defaultView?.removeEventListener('pagehide', detach);
        docs.delete(doc);
      };
      docs.set(doc, detach);
      if (doc !== document) doc.defaultView?.addEventListener('pagehide', detach, { once: true });
      doc.addEventListener('pointerdown', unlock, true);
      doc.addEventListener('pointerup', unlock, true);
      doc.addEventListener('touchend', unlock, true);
      doc.addEventListener('keydown', unlock, true);
    };
    const attachFrame = (frame: HTMLIFrameElement) => {
      try { attach(frame.contentDocument); } catch {}
    };
    const onLoad = (event: Event) => {
      if (event.target instanceof HTMLIFrameElement) attachFrame(event.target);
    };
    attach(document);
    document.querySelectorAll('iframe').forEach(attachFrame);
    document.addEventListener('load', onLoad, true);

    const playOnce = async (ids: string[], userScope: string) => {
      if (!ids.length || !enabledRef.current || audioRef.current?.state !== 'running' || stopped) return;
      const perform = () => {
        if (stopped || !enabledRef.current || audioRef.current?.state !== 'running') return;
        const key = eventsKey + userScope;
        let previous: string[] = [];
        try { const value = JSON.parse(localStorage.getItem(key) || '[]'); if (Array.isArray(value)) previous = value.filter(id => typeof id === 'string'); } catch {}
        const fresh = ids.filter(id => !previous.includes(id));
        if (!fresh.length) return;
        try { if (!playIncomingChime(audioRef.current)) return; } catch { return; }
        try { localStorage.setItem(key, JSON.stringify(Array.from(new Set([...previous, ...fresh])).slice(-1000))); } catch {}
      };
      // One sound per batch across concurrent tabs, when Web Locks is available.
      if (navigator.locks?.request) {
        try { await navigator.locks.request(eventsKey + userScope, perform); } catch {}
      } else perform();
    };

    const poll = async () => {
      if (stopped || busy) return;
      busy = true;
      try {
        const response = await fetch('/api/whatsapp/incoming-notices', { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (stopped || data?.ok !== true || typeof data.scope !== 'string' || !Array.isArray(data.events)) return;
        if (data.scope !== scope) { scope = data.scope; seen = null; }
        const next = nextIncomingSoundEvents(seen, data.events);
        seen = next.seen;
        await playOnce(next.fresh, scope);
      } catch {} finally { busy = false; }
    };
    void poll();
    const timer = window.setInterval(poll, 5000);
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', poll);
      document.removeEventListener('load', onLoad, true);
      for (const detach of Array.from(docs.values())) detach();
      const context = audioRef.current;
      audioRef.current = null;
      if (context && context.state !== 'closed') void context.close().catch(() => {});
    };
  }, [active]);

  const toggle = () => {
    const value = !enabledRef.current;
    enabledRef.current = value;
    setEnabled(value);
    try { localStorage.setItem(preferenceKey, value ? 'on' : 'off'); } catch {}
    // A user turning audio back on provides the gesture to unlock it.
    if (value) {
      try {
        const Constructor = window.AudioContext || (window as any).webkitAudioContext;
        if (Constructor && !audioRef.current) audioRef.current = new Constructor();
        if (audioRef.current?.state !== 'running') void audioRef.current?.resume().catch(() => {});
      } catch {}
    }
  };
  return { enabled, toggle };
}
