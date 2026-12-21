/**
 * How PUBLISH renders the open song for listeners: the same render as EXPORT (one pass, the mix and the chosen stems
 * line up sample for sample, a two-second tail), handed to the publishing session instead of downloaded.
 */
import { RETURN_A, returnsOf } from '@wubl/engine';
import { render, stemTracks } from './export.ts';
import type { Store } from './state.svelte.ts';
import { releaseAudio } from './nostr/release-audio.svelte.ts';

export const PUBLISH_TAIL = 2;

export function connectPublishRender(store: Store): () => void {
  return releaseAudio.connect({
    project: () => store.project,
    stemSources: () => stemTracks(store).map(track => ({
      track, name: track >= RETURN_A ? 'return ' + (returnsOf(store.project)[track - RETURN_A]?.name ?? '') : store.project.tracks[track]?.name || `track ${track + 1}`,
    })),
    async render(tracks, onProgress) {
      const files = await render(store, { what: 'song', as: tracks.length ? 'mix+stems' : 'mix', tail: PUBLISH_TAIL, tracks }, { onProgress });
      const [mix, ...rest] = files;
      if (!mix || mix.track !== undefined) throw new Error('the render made no mix');
      return { mix: mix.blob, stems: rest.flatMap(f => (f.track === undefined ? [] : [{ track: f.track, blob: f.blob }])) };
    },
  });
}
