'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { nextIncomingSoundEvents, playIncomingChime } from '@/lib/whatsappIncomingSound';

const preferenceKey = 'advos-whatsapp-incoming-sound';
const eventsKey = 'advos-whatsapp-sound-played:';
const soundUrl = '/sounds/whatsapp-incoming.wav';
type SoundStatus = 'waiting' | 'ready' | 'blocked' | 'error';
type Pending = { ids: string[]; scope: string; at: number };

function playedIds(scope: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(eventsKey + scope) || '[]');
    return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string') : [];
  } catch { return []; }
}
function rememberPlayed(scope: string, ids: string[]) {
  try { localStorage.setItem(eventsKey + scope, JSON.stringify(Array.from(new Set([...playedIds(scope), ...ids])).slice(-1000))); } catch {}
}

export function useWhatsappIncomingSound(active: boolean) {
  const [enabled, setEnabled] = useState(true);
  const [status, setStatus] = useState<SoundStatus>('waiting');
  const [connectionError, setConnectionError] = useState(false);
  const enabledRef = useRef(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const playingRef = useRef<Promise<boolean> | null>(null);
  const activeRef = useRef(false);
  const lastPlayedAt = useRef(0);

  const getAudio = useCallback(() => {
    if (!audioRef.current) {
      const audio = new Audio(soundUrl);
      audio.preload = 'auto';
      audio.volume = 0.9;
      audioRef.current = audio;
    }
    return audioRef.current;
  }, []);

  const unlockContext = useCallback(() => {
    try {
      const Constructor = window.AudioContext || (window as any).webkitAudioContext;
      if (!Constructor) return;
      const context: AudioContext = contextRef.current || new Constructor();
      contextRef.current = context;
      if (context.state !== 'running') void context.resume().catch(() => {});
    } catch {}
  }, []);

  // Try an actual audio file first, regardless of WebAudio's state.
  // A running WebAudio synthesizer is the fallback if the browser rejects the file.
  const startSound = useCallback((preview = false): Promise<boolean> => {
    if (!activeRef.current || (!preview && !enabledRef.current)) return Promise.resolve(false);
    if (playingRef.current) return playingRef.current;
    if (!preview && Date.now() - lastPlayedAt.current < 650) return Promise.resolve(true);
    const run = async () => {
      let blocked = false;
      try {
        const audio = getAudio();
        audio.muted = false;
        audio.volume = 0.9;
        if (!audio.paused) audio.pause();
        audio.currentTime = 0;
        // Safari and Chrome decide autoplay permission here; don't drop the event
        // just because an AudioContext is suspended or has not been created yet.
        let timer: number | undefined;
        try {
          await Promise.race([audio.play(), new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error('Audio loading timeout')), 2500); })]);
        } finally { if (timer !== undefined) window.clearTimeout(timer); }
        if (!activeRef.current) return false;
        lastPlayedAt.current = Date.now();
        setStatus('ready');
        return true;
      } catch (error: any) { blocked = error?.name === 'NotAllowedError'; audioRef.current?.pause(); }
      if (!activeRef.current || (!preview && !enabledRef.current)) return false;
      try {
        const context = contextRef.current;
        if (context && playIncomingChime(context)) {
          if (!activeRef.current) return false;
          lastPlayedAt.current = Date.now();
          setStatus('ready');
          return true;
        }
      } catch {}
      if (activeRef.current) setStatus(blocked ? 'blocked' : 'error');
      return false;
    };
    const attempt = run();
    playingRef.current = attempt;
    void attempt.finally(() => { if (playingRef.current === attempt) playingRef.current = null; });
    return attempt;
  }, [getAudio]);

  const retryPending = useCallback(() => {
    const pending = pendingRef.current;
    if (!pending || !enabledRef.current || Date.now() - pending.at > 60_000) {
      pendingRef.current = null;
      return;
    }
    const ids = pending.ids.filter(id => !playedIds(pending.scope).includes(id));
    if (!ids.length) { pendingRef.current = null; return; }
    // Invoke play directly from the real gesture, not from a timer or promise chain.
    void startSound().then(ok => {
      if (ok) { rememberPlayed(pending.scope, ids); if (pendingRef.current === pending) pendingRef.current = null; }
    });
  }, [startSound]);

  useEffect(() => {
    if (!active) return;
    const restore = () => {
      try {
        const value = localStorage.getItem(preferenceKey) !== 'off';
        enabledRef.current = value;
        setEnabled(value);
        if (!value) { pendingRef.current = null; audioRef.current?.pause(); }
      } catch {}
    };
    restore();
    const onStorage = (event: StorageEvent) => { if (event.key === preferenceKey) restore(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [active]);

  useEffect(() => {
    if (!active) return;
    activeRef.current = true;
    getAudio();
    let stopped = false;
    let busy = false;
    let queued = false;
    let scope = '';
    let seen: Set<string> | null = null;
    const docs = new Map<Document, () => void>();

    const unlock = (event: Event) => {
      if (!event.isTrusted || !enabledRef.current || stopped) return;
      unlockContext();
      // Explicit sound controls handle playback themselves. Do not start a
      // pending alert on pointerdown and then repeat it on the same click.
      const target = event.target as Element | null;
      if (!target?.closest?.('[data-whatsapp-sound-control]')) retryPending();
    };
    const attach = (doc: Document | null) => {
      if (!doc || docs.has(doc)) return;
      const events = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
      const detach = () => {
        for (const name of events) doc.removeEventListener(name, unlock, true);
        doc.defaultView?.removeEventListener('pagehide', detach);
        docs.delete(doc);
      };
      docs.set(doc, detach);
      if (doc !== document) doc.defaultView?.addEventListener('pagehide', detach, { once: true });
      for (const name of events) doc.addEventListener(name, unlock, true);
    };
    const attachFrame = (frame: HTMLIFrameElement) => { try { attach(frame.contentDocument); } catch {} };
    const onLoad = (event: Event) => { if (event.target instanceof HTMLIFrameElement) attachFrame(event.target); };
    attach(document);
    document.querySelectorAll('iframe').forEach(attachFrame);
    document.addEventListener('load', onLoad, true);

    const playOnce = async (ids: string[], userScope: string) => {
      if (!ids.length || !enabledRef.current || stopped) return;
      const perform = async () => {
        if (stopped || !enabledRef.current) return;
        const previous = playedIds(userScope);
        const fresh = ids.filter(id => !previous.includes(id));
        if (!fresh.length) return;
        const ok = await startSound();
        if (stopped || !enabledRef.current) return;
        if (ok) {
          rememberPlayed(userScope, fresh);
        } else {
          const pending = pendingRef.current;
          const prior = pending?.scope === userScope && Date.now() - pending.at < 60_000 ? pending.ids : [];
          pendingRef.current = { ids: Array.from(new Set([...prior, ...fresh])).slice(-200), scope: userScope, at: Date.now() };
        }
      };
      if (navigator.locks?.request) {
        try { await navigator.locks.request(eventsKey + userScope, perform); } catch {}
      } else await perform();
    };

    const poll = async () => {
      if (stopped) return;
      if (busy) { queued = true; return; }
      busy = true;
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch('/api/whatsapp/incoming-notices', { cache: 'no-store', signal: controller.signal, credentials: 'same-origin' });
        if (!response.ok) throw new Error('incoming-notices');
        const data = await response.json();
        if (stopped) return;
        if (data?.ok !== true || typeof data.scope !== 'string' || !Array.isArray(data.events)) throw new Error('incoming-notices');
        setConnectionError(false);
        if (data.scope !== scope) { scope = data.scope; seen = null; pendingRef.current = null; }
        const pending = pendingRef.current;
        if (pending?.scope === scope) {
          const muted = new Set<string>(data.events.filter((event: any) => event?.muted === true).map((event: any) => event.id));
          pending.ids = pending.ids.filter(id => !muted.has(id));
          if (!pending.ids.length) pendingRef.current = null;
        }
        const next = nextIncomingSoundEvents(seen, data.events);
        seen = next.seen;
        await playOnce(next.fresh, scope);
      } catch { if (!stopped) setConnectionError(true); } finally {
        window.clearTimeout(timeout);
        busy = false;
        if (queued && !stopped) { queued = false; void poll(); }
      }
    };
    void poll();
    const timer = window.setInterval(poll, 5000);
    window.addEventListener('focus', poll);
    window.addEventListener('advos:whatsapp-incoming-refresh', poll);
    document.addEventListener('visibilitychange', poll);
    return () => {
      stopped = true;
      activeRef.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
      window.removeEventListener('advos:whatsapp-incoming-refresh', poll);
      document.removeEventListener('visibilitychange', poll);
      document.removeEventListener('load', onLoad, true);
      for (const detach of Array.from(docs.values())) detach();
      audioRef.current?.pause();
      audioRef.current = null;
      pendingRef.current = null;
      const context = contextRef.current;
      contextRef.current = null;
      if (context && context.state !== 'closed') void context.close().catch(() => {});
    };
  }, [active, getAudio, retryPending, startSound, unlockContext]);

  const toggle = () => {
    const value = !enabledRef.current;
    enabledRef.current = value;
    setEnabled(value);
    try { localStorage.setItem(preferenceKey, value ? 'on' : 'off'); } catch {}
    if (value) unlockContext();
    else { pendingRef.current = null; audioRef.current?.pause(); setStatus('waiting'); }
  };
  const test = () => {
    unlockContext();
    const pending = pendingRef.current;
    void startSound(true).then(ok => {
      if (ok && pending) {
        rememberPlayed(pending.scope, pending.ids);
        if (pendingRef.current === pending) pendingRef.current = null;
      }
    });
  };
  return { enabled, toggle, test, status, connectionError };
}
