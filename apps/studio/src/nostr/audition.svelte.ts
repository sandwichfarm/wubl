import type { Store } from '../state.svelte.ts';
import { PreviewPlayer, previewInstruments } from './preview-player.ts';
import { decodeAudio, hasAudio, playable, type PreviewWindow } from './preview-window.ts';
import type { RowView } from './social.ts';
import type { DiscoverModel } from './discover.svelte.ts';
import { waveformSource } from './account.svelte.ts';

/** One audition per window. A late reply from the worker must never start the wrong sound. */
export class Audition {
  private player: PreviewPlayer;
  private read?: AbortController;
  private frame = 0;
  revision = $state<string>();
  playing = $state(false);
  progress = $state(0);
  error = $state('');
  choice = $state('');
  instruments = $derived.by(() => previewInstruments(this.store));

  constructor(private store: Store, private model: DiscoverModel, private previews: PreviewWindow) {
    this.player = new PreviewPlayer(store);
  }

  instrument(row: RowView) {
    const usable = this.instruments.filter(o => !o.disabled);
    return usable.find(o => o.id === this.choice) ?? usable.find(o => o.drums === (row.subtype === 'drums')) ?? usable[0];
  }

  choose(row: RowView, id: string): void {
    this.choice = id;
    if (this.revision === row.revision) void this.toggle(row, 0);
  }

  stop(): void {
    this.read?.abort();
    this.read = undefined;
    cancelAnimationFrame(this.frame);
    this.player.stop();
    this.revision = undefined;
    this.playing = false;
    this.progress = 0;
    this.error = '';
  }

  close(): void { this.stop(); this.player.dispose(); }

  private tick = () => {
    this.playing = this.player.playing;
    if (this.playing) this.progress = this.player.progress;
    this.frame = requestAnimationFrame(this.tick);
  };

  /** With an offset, start a new pass even when this row is already playing. */
  async toggle(row: RowView, offset?: number): Promise<void> {
    const session = this.model.session;
    if (!session || !playable(row)) return;
    const same = this.revision === row.revision;
    if (!same && !hasAudio(row) && this.store.renderBlocks()) return;
    this.model.select(row.key);
    if (same && offset !== undefined && this.player.seekAudio(offset)) {
      this.progress = offset;
      return;
    }
    this.stop();
    if (same && offset === undefined) return;
    const { signal } = this.read = new AbortController();
    this.revision = row.revision;
    this.progress = offset ?? 0;
    try {
      let finished: Promise<void>;
      if (hasAudio(row)) {
        const [pcm] = await Promise.all([
          session.previewAudio(row.key, row.revision, { signal, decodeAudio,
            onWaveform: waveformSource() === 'publisher' ? undefined : d => {
              if (!signal.aborted) this.previews.measured(row, d);
            } }),
          this.player.prepareAudio(),
        ]);
        if (signal.aborted) return;
        finished = this.player.playAudio(pcm, offset);
      } else {
        const option = this.instrument(row);
        if (!option) throw new Error('Load or unmute an instrument to hear this clip.');
        const [clip] = await Promise.all([this.previews.request(row), this.store.studio.resume()]);
        if (signal.aborted) return;
        if (clip?.kind !== 'notes') throw new Error(clip?.kind === 'error' ? clip.message : 'This clip has no notes.');
        finished = this.player.playNotes(option.id, clip, clip.bpm);
      }
      this.tick();
      await finished;
      if (!signal.aborted) this.stop();
    } catch (e) {
      if (signal.aborted) return;
      this.stop();
      this.error = e instanceof Error ? e.message : 'Preview unavailable';
    }
  }
}
