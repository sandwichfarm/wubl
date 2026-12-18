import { emptyClip, PPQ, recordNote, TICKS_PER_BAR, type Clip } from '@wubl/engine';

interface Strike { pitch: number; vel: number; start: number; end?: number }

/** Recent Push 3 notes on one instrument. Use a monotonic clock so Capture
 * works before Play, and keep a bounded history even during long rolls. */
export class MidiCapture {
  private strikes: Strike[] = [];
  private active = new Map<number, Strike>();

  get available(): boolean { return this.strikes.length > 0; }

  clear(): void {
    this.strikes = [];
    this.active.clear();
  }

  on(pitch: number, vel: number): void {
    const strike = { pitch, vel, start: performance.now() };
    this.active.set(pitch, strike);
    this.strikes.push(strike);
    if (this.strikes.length > 512) this.strikes.shift();
  }

  off(pitch: number): void {
    const strike = this.active.get(pitch);
    if (strike) strike.end = performance.now();
    this.active.delete(pitch);
  }

  /** Anchor the phrase to its first attack within Fixed Length, ending at
   * the last played note. Waiting before pressing Capture adds no silence. */
  clip(bpm: number, bars: number, grid: number): Clip | null {
    if (!this.available) return null;
    const now = performance.now();
    const rate = bpm * PPQ / 60000;
    const span = bars * TICKS_PER_BAR;
    const end = Math.max(...this.strikes.map(n => n.end ?? now));
    const notes = this.strikes.filter(n => ((n.end ?? now) - end) * rate > -span);
    const start = Math.max(notes[0]!.start, end - span / rate);
    let clip = emptyClip('CAPTURE', bars);
    for (const n of notes) {
      const startTick = Math.max(0, (n.start - start) * rate);
      const endTick = ((n.end ?? now) - start) * rate;
      if (Math.round(startTick / grid) * grid >= span) continue;
      clip = recordNote(clip, { pitch: n.pitch, vel: n.vel, startTick, endTick }, grid);
    }
    return clip.notes.length ? clip : null;
  }
}
