/** What opening a shared song or sample needs from the studio: the song opener and the sample store, loaded on use. */
import type { SongOrigin } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';

export async function openDeps(store: Store, signal: AbortSignal, progress: (text: string) => void) {
  const [lib, samples] = await Promise.all([import('../library.ts'), import('../samples.ts')]);
  // Fetched, checked and decoded in the session's worker; only the result is handed to the studio.
  return {
    signal, progress, getSample: samples.getSample, decodeAudio: samples.decodeAudioFile,
    openSong: async (zip: Uint8Array, origin?: SongOrigin) => lib.openedNote(await lib.openSongFile(store, zip, { origin })),
    putSample: async (pcm: Float32Array, name: string) => { const r = await samples.putSample(pcm, name); return r.ok ? { ok: true as const, id: r.id } : r; },
  };
}
