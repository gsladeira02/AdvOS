export type IncomingSoundEvent = { id: string; muted: boolean };

// The first successful response is a silent baseline. Keep seen IDs even when
// a conversation is muted, marked unread, deleted, or the window is reopened.
export function nextIncomingSoundEvents(previous: Set<string> | null, events: IncomingSoundEvent[]) {
  const seen = new Set(previous || []);
  const fresh: string[] = [];
  for (const event of events) {
    if (!event || typeof event.id !== 'string' || !event.id || typeof event.muted !== 'boolean') continue;
    if (!seen.has(event.id)) {
      if (previous && !event.muted) fresh.push(event.id);
      seen.add(event.id);
    }
  }
  return { seen: new Set(Array.from(seen).slice(-4000)), fresh };
}

// Original two-note bell with a gentle attack and decay; no proprietary audio.
export function playIncomingChime(context: AudioContext) {
  if (context.state !== 'running') return false;
  const start = context.currentTime + 0.015;
  const master = context.createGain();
  master.gain.value = 0.35;
  master.connect(context.destination);
  const notes = [{ frequency: 880, at: 0, duration: 0.38 }, { frequency: 1318.51, at: 0.115, duration: 0.52 }];
  for (const note of notes) {
    const time = start + note.at;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(note.frequency, time);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(0.24, time + 0.018);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + note.duration);
    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); if (note === notes[1]) master.disconnect(); };
    oscillator.start(time);
    oscillator.stop(time + note.duration + 0.01);
  }
  return true;
}
