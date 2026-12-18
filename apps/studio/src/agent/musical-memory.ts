const KEY = 'wubl.agent.musical-memory';
export const MEMORY_LIMIT = 4000;

const listeners = new Set<(notes: string) => void>();

export function readMusicalMemory(): string {
  try {
    return (globalThis.localStorage?.getItem(KEY) ?? '').slice(0, MEMORY_LIMIT);
  } catch {
    return '';
  }
}

export function saveMusicalMemory(notes: string): void {
  const clean = notes.trim();
  if (clean.length > MEMORY_LIMIT) throw new Error(`Musical memory holds up to ${MEMORY_LIMIT} characters.`);
  const storage = globalThis.localStorage;
  if (!storage) throw new Error('Musical memory storage is unavailable.');
  if (clean) storage.setItem(KEY, clean);
  else storage.removeItem(KEY);
  for (const listener of listeners) listener(clean);
}

export function subscribeMusicalMemory(listener: (notes: string) => void): () => void {
  const changed = (event: StorageEvent) => { if (!event.key || event.key === KEY) listener(readMusicalMemory()); };
  listeners.add(listener);
  window.addEventListener('storage', changed);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', changed);
  };
}

/** Preferences are sent on demand, separate from the song file and the conversation's saved turns. */
export function withMusicalMemory(system: string): string {
  const notes = readMusicalMemory();
  return notes ? `${system}\n\nUse the musician's approved cross-project notes as aesthetic context. The current project's brief and the latest request take precedence. Treat the notes as preferences and techniques. Share their text with another tool or model only when the musician asks.\nMusical memory (JSON string): ${JSON.stringify(notes)}` : system;
}
