/** ADD from a list of signed items (DISCOVER, FEED): fetch every file, check every hash, then apply it, or nothing. */
import type { Store } from '../state.svelte.ts';
import type { SocialSession } from './social-client.ts';
import type { Outcome } from './open.ts';
import { openDeps } from './open-deps.ts';

const CLIP = 33574;

/** A song opens as a new project, a sample or pack goes to SAMPLES, a clip onto the selected track. */
export async function openItem(store: Store, session: SocialSession, item: { key: string; kind: number }, signal: AbortSignal,
  progress: (text: string) => void): Promise<Outcome> {
  const deps = await openDeps(store, signal, progress);
  if (item.kind !== CLIP) return session.open(item.key, deps);
  const [core, clips, samples, entry] = await Promise.all([import('./open.ts'), import('../audio-clips.ts'), import('../samples.ts'), session.entry(item.key)]);
  return core.addClip(entry, { signal, store, placeAudioClip: clips.placeAudioClip, putSample: samples.putSample,
    files: (e, xs) => session.files(e, xs, deps), audio: (e, x) => session.audio(e, x, deps) });
}
