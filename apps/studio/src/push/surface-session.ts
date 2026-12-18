import type { Store } from '../state.svelte.ts';
import { CC, sceneCC, type PushColor, type PushFrame } from './protocol.ts';

const block = (i: number) => Math.max(0, Math.floor(i / 8) * 8);
const bound = (first: number, size: number) => Math.max(0, Math.min(block(size - 1), first));
const outside = (i: number, first: number) => i < first || i >= first + 8;
const colorTable: Record<string, PushColor> = {
  '#FF6B1A': 'orange', '#3D7BFF': 'blue', '#1FD18A': 'green', '#9B5CFF': 'purple',
  '#FFD21F': 'yellow', '#19D3E6': 'cyan', '#FF3DA8': 'pink', '#F4F4F4': 'white',
};
/** Keep stock track colors exact, use hue for user-picked colors. */
function trackColor(hex: string): PushColor {
  const exact = colorTable[hex.toUpperCase()];
  if (exact) return exact;
  const rgb = hex.match(/^#(..)(..)(..)$/);
  if (!rgb) return 'cyan';
  const [r, g, b] = rgb.slice(1).map(x => parseInt(x, 16)) as [number, number, number];
  const max = Math.max(r, g, b), diff = max - Math.min(r, g, b);
  if (diff < 24) return 'white';
  const h = ((max === r ? (g - b) : max === g ? 2 * diff + b - r : 4 * diff + r - g) / diff + 6) % 6;
  return h < 0.25 || h > 5.75 ? 'red' : h < 0.75 ? 'orange' : h < 1.35 ? 'yellow' : h < 2.65 ? 'green'
    : h < 3.45 ? 'cyan' : h < 4.35 ? 'blue' : h < 4.95 ? 'purple' : 'pink';
}

/** Browsing the window needn't move the editor. Actual selection changes from
 * elsewhere in Wubl bring the new selection back into view. */
export class SessionGrid {
  left = 0;
  top = 0;
  private track = -1;
  private scene = -1;
  constructor(private store: Store) { this.sync(); }

  sync(): void {
    const s = this.store;
    this.pan(0, 0);
    if (this.track !== s.track && outside(s.track, this.left)) this.left = block(s.track);
    if (this.scene !== s.scene && outside(s.scene, this.top)) this.top = block(s.scene);
    this.track = s.track;
    this.scene = s.scene;
  }

  pan(dx: number, dy: number): void {
    this.left = bound(this.left + dx, this.store.project.tracks.length);
    this.top = bound(this.top + dy, this.store.project.scenes.length);
  }

  jump(x: number, y: number): void {
    if (x * 8 < this.store.project.tracks.length && y * 8 < this.store.project.scenes.length) {
      this.left = x * 8;
      this.top = y * 8;
    }
  }

  get label(): string {
    const p = this.store.project;
    return `SESSION T${this.left + 1}-${Math.min(this.left + 8, p.tracks.length)} S${this.top + 1}-${Math.min(this.top + 8, p.scenes.length)}`;
  }

  private overview(frame: PushFrame): void {
    const s = this.store;
    frame.padLabels.fill('Unused');
    for (let first = 0; first < s.project.tracks.length; first += 8) {
      for (let row = 0; row < s.project.scenes.length; row += 8) {
        const i = row + first / 8;
        frame.padText[i] = `${first + 1}/${row + 1}`;
        const active = s.playing && s.tracks.slice(first, first + 8).some(t => t.slot !== null && !outside(t.slot, row));
        frame.pads[i] = block(this.left) === first && block(this.top) === row ? 'white' : active ? 'green' : 'blue';
        frame.padLabels[i] = `Jump to track ${first + 1}, scene ${row + 1}`;
      }
    }
  }

  draw(frame: PushFrame, overview: boolean, bright: boolean): void {
    if (overview) { this.overview(frame); return; }
    const s = this.store;
    const tracks = s.project.tracks.slice(this.left, this.left + 8);
    // Reserve steady green for playback and pulsing red for takes, even when
    // the project itself uses those colors. The pad state also drives UI icons.
    const colors = tracks.map(t => {
      const color = trackColor(t.color);
      return color === 'green' ? 'cyan' : color === 'red' ? 'pink' : color;
    });
    for (let y = 0; y < 8; y++) {
      const row = this.top + y, cc = sceneCC(y);
      frame.sceneText[y] = String(row + 1).padStart(2, '0');
      const exists = s.project.tracks.some(t => t.slots[row]);
      const active = s.playing && s.tracks.some(t => t.slot === row);
      frame.buttons[cc] = s.tracks.some(t => t.queued === row) ? bright ? 'amber' : 'dim' : active ? 'green' : exists ? 'white' : 'dim';
      frame.buttonLabels[cc] = `Launch scene ${row + 1} ${s.project.scenes[row]?.name ?? ''}`;
      for (let x = 0; x < 8; x++) {
        const i = y * 8 + x, track = this.left + x;
        const t = tracks[x], view = s.tracks[track];
        if (!t || t.group) { frame.padLabels[i] = t ? `${t.name} group` : 'Unused'; continue; }
        const clip = t.slots[row];
        frame.padText[i] = clip?.name.slice(0, 7) ?? '';
        const selected = track === s.track && row === s.scene;
        if (selected) frame.selectedPad = i;
        const recording = s.take?.track === track && s.take.slot === row;
        const playing = s.playing && view?.slot === row;
        const pending = view?.queued === row || (playing && view?.queued === null);
        const armed = s.rec && s.armed === track && !clip;
        frame.padStates[i] = recording ? 'recording' : pending ? 'queued' : playing ? 'playing' : null;
        const action = frame.padStates[i] ?? (armed ? 'record here' : clip ? 'launch' : 'empty');
        frame.padLabels[i] = `${t.name}, scene ${row + 1}${clip ? ', ' + clip.name : ''}, ${action}${selected ? ', selected' : ''}`;
        if (recording) frame.pads[i] = bright ? 'red' : 'pink';
        else if (pending) frame.pads[i] = bright ? 'amber' : 'dim';
        else if (playing) frame.pads[i] = 'green';
        else if (armed) frame.pads[i] = 'pink';
        else if (clip) frame.pads[i] = t.mute ? 'dim' : colors[x]!;
        else if (selected) frame.pads[i] = 'dim';
      }
    }
  }

  drawTracks(frame: PushFrame, state: number | null): void {
    const s = this.store;
    for (let x = 0; x < 8; x++) {
      const i = this.left + x, t = s.project.tracks[i];
      if (!t) continue;
      const cc = CC.track + x, color = trackColor(t.color);
      const selected = s.track === i && s.bus === null;
      frame.trackNames[x] = t.name;
      frame.buttons[cc] = selected ? 'white' : s.armed === i ? 'red' : t.solo ? 'yellow' : t.mute ? 'dim' : color === 'white' ? 'cyan' : color;
      frame.buttonLabels[cc] = `Track ${i + 1} ${t.name}${selected ? ', selected' : ''}${s.armed === i ? ', armed' : ''}${t.mute ? ', muted' : ''}${t.solo ? ', solo' : ''}`;
      if (state === null) continue;
      const action = state === CC.mute ? 'Mute' : state === CC.solo ? 'Solo' : 'Stop';
      frame.buttonLabels[CC.upper + x] = `${action} ${t.name}`;
      frame.buttons[CC.upper + x] = state === CC.mute ? t.mute ? 'amber' : 'dim' : state === CC.solo ? t.solo ? 'blue' : 'dim'
        : s.playing && s.tracks[i]?.slot != null ? 'green' : 'dim';
    }
  }
}
