import { emptyClip, newId, SCENES, TICKS_PER_BAR, type Clip, type DeviceRef, type Note, type Project, type Track } from '@wubl/engine';
import type { Hello, ParamSpec } from '@wubl/protocol';
import { BLOCK, SAMPLE_RATE, Studio, type DeviceInfo, type Meters } from './audio/studio.ts';
import { BUNDLED_DEVICES } from './generated/devices.ts';
import { saveProject } from './persist.ts';

export type View = 'session' | 'device' | 'clip' | 'mix';

export interface TrackView {
  slot: number | null;
  queued: number | null | undefined;
  progress: number; // 0..1 through the playing clip
}

/** The one store. Project edits are immutable replacements, so the scheduler always sees a consistent snapshot. */
export class Store {
  project = $state.raw<Project>(null as unknown as Project);
  view = $state<View>('session');
  track = $state(0);
  scene = $state(0);
  deviceSlot = $state(0);
  page = $state(0);
  octave = $state(4);
  velocity = $state(0.8);
  started = $state(false);
  midiInputs = $state(0);
  audioRunning = $state(false);
  status = $state('');
  /** Frame currently heard (output latency compensated), updated every animation frame. */
  frame = $state(0);
  meters = $state.raw<Meters>({ peaks: Array(8).fill(0), master: [0, 0], starved: Array(8).fill(0) });
  devices = $state.raw<DeviceInfo[]>([]);
  tracks = $state.raw<TrackView[]>([]);
  tick = $state<number | null>(null);
  horizon = $state(40);
  liveMs = $state(0);
  xruns = $state(0);
  incPerSec = $state(0);
  playing = $state(false);
  exportProgress = $state<number | null>(null);
  readonly studio: Studio;
  private saveTimer = 0;

  constructor(project: Project, frames: HTMLElement) {
    this.project = project;
    this.studio = new Studio(project, frames);
    this.studio.onSurfaceParam = (inst, id, v) => this.setParam(inst, id, v);
    this.studio.subscribe(() => {
      this.meters = this.studio.meters;
      this.devices = this.studio.deviceInfos().map((d) => ({ ...d }));
      this.horizon = this.studio.horizonLock ?? this.studio.horizonMs;
      this.liveMs = this.studio.liveLatencyMs;
      this.xruns = this.studio.xruns;
      this.incPerSec = this.studio.incPerSec;
    });
    const loop = () => {
      const ctx = this.studio.ctx;
      const f = Math.max(0, Math.round((ctx.currentTime - (ctx.outputLatency || 0)) * SAMPLE_RATE));
      this.frame = f;
      this.audioRunning = ctx.state === 'running';
      const s = this.studio.scheduler;
      this.playing = s.playing;
      this.tick = s.tickAtFrame(f);
      this.tracks = this.project.tracks.map((t, i) => {
        const st = s.trackAt(i, f);
        const clip = st.slot !== null ? t.slots[st.slot] : null;
        const progress = clip && this.tick !== null ? (((this.tick - st.startTick) % clip.lengthTicks) + clip.lengthTicks) % clip.lengthTicks / clip.lengthTicks : 0;
        return { slot: st.slot, queued: st.queued, progress };
      });
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  async start(): Promise<void> {
    if (this.started) return;
    await this.studio.start();
    await this.studio.resume();
    this.started = true;
    this.status = 'loading devices';
    await this.studio.syncDevices();
    this.status = '';
    void this.startMidi();
  }

  /** Web MIDI input, if the browser has it: notes play the selected track. */
  private async startMidi(): Promise<void> {
    const nav = navigator as Navigator & { requestMIDIAccess?: () => Promise<MIDIAccess> };
    if (!nav.requestMIDIAccess) return;
    try {
      const access = await nav.requestMIDIAccess();
      const bind = () => {
        let n = 0;
        access.inputs.forEach((input) => {
          n++;
          input.onmidimessage = (e) => {
            const d = e.data;
            if (!d || d.length < 3) return;
            const cmd = d[0]! & 0xf0;
            if (cmd === 0x90 && d[2]! > 0) this.noteOn(d[1]!, d[2]! / 127);
            else if (cmd === 0x80 || (cmd === 0x90 && d[2] === 0)) this.noteOff(d[1]!);
          };
        });
        this.midiInputs = n;
      };
      bind();
      access.onstatechange = bind;
    } catch { /* permission refused: keyboard still works */ }
  }

  // ---------------------------------------------------------------- edits

  edit(fn: (p: Project) => Project, opts: { devices?: boolean } = {}): void {
    this.project = fn(this.project);
    this.studio.setProject(this.project);
    if (opts.devices) void this.studio.syncDevices();
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void saveProject(this.project), 400);
  }

  editTrack(i: number, fn: (t: Track) => Track, opts: { devices?: boolean } = {}): void {
    this.edit((p) => ({ ...p, tracks: p.tracks.map((t, j) => (j === i ? fn(t) : t)) }), opts);
  }

  setClip(track: number, slot: number, clip: Clip | null): void {
    this.editTrack(track, (t) => ({ ...t, slots: t.slots.map((c, j) => (j === slot ? clip : c)) }));
  }

  get selectedTrack(): Track { return this.project.tracks[this.track]!; }
  get selectedClip(): Clip | null { return this.selectedTrack.slots[this.scene] ?? null; }

  /** The device at the selected chain position (0 = instrument). */
  get selectedDevice(): DeviceRef | null {
    const t = this.selectedTrack;
    return this.deviceSlot === 0 ? t.instrument : t.effects[this.deviceSlot - 1] ?? null;
  }

  info(ref: DeviceRef | null): DeviceInfo | undefined {
    return ref ? this.devices.find((d) => d.instanceId === ref.id) : undefined;
  }

  hello(ref: DeviceRef | null): Hello | null { return this.info(ref)?.hello ?? null; }

  isDrumTrack(i = this.track): boolean {
    const inst = this.project.tracks[i]?.instrument;
    return !!this.hello(inst ?? null)?.voices || inst?.kind === 'drums';
  }

  createClip(track = this.track, slot = this.scene, bars = 1): void {
    const letter = 'ABCDEFGH'[slot] ?? 'X';
    this.setClip(track, slot, { ...emptyClip(`${letter}${track + 1}`, bars) });
  }

  duplicateClip(track = this.track, slot = this.scene): void {
    const c = this.project.tracks[track]?.slots[slot];
    if (!c) return;
    const to = this.project.tracks[track]!.slots.findIndex((x, j) => j > slot && x === null);
    if (to < 0) return;
    this.setClip(track, to, { ...c, id: newId('clip'), name: c.name });
    this.scene = to;
  }

  setNotes(fn: (notes: readonly Note[]) => Note[]): void {
    const c = this.selectedClip;
    if (!c) return;
    this.setClip(this.track, this.scene, { ...c, notes: fn(c.notes) });
  }

  setClipBars(bars: number): void {
    const c = this.selectedClip;
    if (!c) return;
    const L = bars * TICKS_PER_BAR;
    this.setClip(this.track, this.scene, { ...c, lengthTicks: L, notes: c.notes.filter((n) => n.tick < L) });
  }

  addDevice(kind: string, track = this.track): void {
    const bundled = BUNDLED_DEVICES.find((d) => d.id === kind);
    if (!bundled) return;
    const ref: DeviceRef = { id: newId(kind), kind, params: {} };
    this.editTrack(track, (t) => {
      if (bundled.role === 'instrument') return { ...t, instrument: ref, name: /^\d+$/.test(t.name) ? kind.toUpperCase().slice(0, 6) : t.name };
      if (t.effects.length >= 2) return { ...t, effects: [t.effects[0]!, ref] };
      return { ...t, effects: [...t.effects, ref] };
    }, { devices: true });
    this.deviceSlot = bundled.role === 'instrument' ? 0 : Math.min(2, this.selectedTrack.effects.length);
  }

  /** Load a device published as a napplet (naddr1… / nevent1…) onto the selected track. Its hello must match the slot's role. */
  async addAddress(address: string, role: 'instrument' | 'effect'): Promise<void> {
    const a = address.trim().replace(/^nostr:/, '');
    this.status = 'resolving device…';
    try {
      const dev = await this.studio.resolveAddress(a);
      this.status = `verified ${dev.title} · sha256 ${dev.hash.slice(0, 10)}…`;
    } catch (e) {
      this.status = `could not load: ${e instanceof Error ? e.message : String(e)}`;
      return;
    }
    const ref: DeviceRef = { id: newId('napplet'), kind: a, params: {} };
    this.editTrack(this.track, (t) => (role === 'instrument' ? { ...t, instrument: ref } : { ...t, effects: [...t.effects.slice(0, 1), ref] }), { devices: true });
    setTimeout(() => { if (this.status.startsWith('verified')) this.status = ''; }, 4000);
  }

  removeDevice(track: number, slot: number): void {
    this.editTrack(track, (t) => (slot === 0 ? { ...t, instrument: null } : { ...t, effects: t.effects.filter((_, i) => i !== slot - 1) }), { devices: true });
    this.deviceSlot = 0;
  }

  setParam(instanceId: string, id: string, value: number): void {
    this.edit((p) => ({
      ...p,
      tracks: p.tracks.map((t) => {
        const upd = (d: DeviceRef | null) => (d && d.id === instanceId ? { ...d, params: { ...d.params, [id]: value } } : d);
        return { ...t, instrument: upd(t.instrument), effects: t.effects.map((e) => upd(e)!) };
      }),
    }));
    this.studio.scheduler.param(instanceId, id, value);
  }

  paramValue(ref: DeviceRef, spec: ParamSpec): number { return ref.params[spec.id] ?? spec.default; }

  // ---------------------------------------------------------------- transport

  togglePlay(): void {
    void this.studio.resume();
    const s = this.studio.scheduler;
    if (s.playing) s.stop();
    else s.play();
  }

  launch(track: number, slot: number): void {
    void this.studio.resume();
    const t = this.project.tracks[track];
    const view = this.tracks[track];
    if (!t?.slots[slot]) { this.studio.scheduler.launch(track, null); return; }
    if (view && view.slot === slot && this.playing) this.studio.scheduler.launch(track, null);
    else this.studio.scheduler.launch(track, slot);
  }

  launchScene(row: number): void { void this.studio.resume(); this.studio.scheduler.launchScene(row); }

  setBpm(bpm: number): void {
    const b = Math.round(Math.min(300, Math.max(20, bpm)) * 100) / 100;
    this.studio.scheduler.setBpm(b);
    this.edit((p) => ({ ...p, bpm: b }));
  }

  noteOn(note: number, vel = this.velocity): void { void this.studio.resume(); this.studio.scheduler.live(this.track, { kind: 'on', note, vel }); }
  noteOff(note: number): void { this.studio.scheduler.live(this.track, { kind: 'off', note }); }

  setHorizonLock(ms: number | null): void { this.studio.horizonLock = ms; this.horizon = ms ?? this.studio.horizonMs; }

  async exportScenes(mode: 'song' | 'scene'): Promise<Blob | null> {
    const p = this.project;
    const barsOf = (row: number) => Math.max(1, ...p.tracks.map((t) => Math.round((t.slots[row]?.lengthTicks ?? 0) / TICKS_PER_BAR)));
    const rows = mode === 'scene' ? [this.scene] : [...Array(SCENES).keys()].filter((r) => p.tracks.some((t) => t.slots[r]));
    if (rows.length === 0) return null;
    const seq = rows.map((row) => ({ row, bars: mode === 'scene' ? barsOf(row) * 4 : barsOf(row) * 2 }));
    this.exportProgress = 0;
    try {
      return await this.studio.exportWav(seq, 2, (x) => { this.exportProgress = x; });
    } finally {
      this.exportProgress = null;
    }
  }
}

export { BLOCK, SAMPLE_RATE };
