import type { Store } from './state.svelte.ts';

type Host = Pick<Store, 'project' | 'projectEpoch' | 'track' | 'noteOn' | 'noteOff' | 'renderBlocks'>;

/** A Push track change can happen between any other controller's press and
 * release. Follow the original track through reorders, but never into a new song. */
export class HeldNotes<Key> {
  private held = new Map<Key, { note: number; track: string; epoch: number }>();
  constructor(private host: Host) {}

  press(key: Key, note: number, velocity?: number, frame?: number): void {
    this.release(key, frame);
    const track = this.host.project.tracks[this.host.track];
    if (!track || this.host.renderBlocks()) return;
    this.held.set(key, { note, track: track.id, epoch: this.host.projectEpoch });
    this.host.noteOn(note, velocity, frame);
  }

  release(key: Key, frame?: number): void {
    const start = this.held.get(key);
    if (!start) return;
    this.held.delete(key);
    if (start.epoch !== this.host.projectEpoch) return;
    const track = this.host.project.tracks.findIndex(t => t.id === start.track);
    if (track >= 0) this.host.noteOff(start.note, frame, track);
  }

  releaseAll(): void {
    for (const key of this.held.keys()) this.release(key);
  }
}
