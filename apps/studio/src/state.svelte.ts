import { meterBar, meterMap, normalizeMeter, sceneBarTicks, sceneLengthTicks, validMeter, type MeterPoint } from '@wubl/engine';
import { exportScenes } from './export.ts';
import { RENDER_REASON, soundChanged, watchRender } from './live-render.ts';
import { allChains, BUS_FX, MASTER_CHAIN, RETURN_A, RINGS, chainEffects, chainInstrument, chainName, editModule, findModule, isBus, isReturn, returnsOf, withChainEffects, withSend, type Bus, type Send, emptyArrangement, emptyClip, hasRegions, LIVE, newId, resolveSidechains, sidechainChoices, type SidechainSource, newRegion, placeRegion, PPQ, recordNote, regionEnd, SCENES, TICKS_PER_BAR, TICKS_PER_STEP, type Arrangement, type AutoPoint, type Clip, type DeviceRef, type Loop, type Note, type Project, type Region, type SceneFollow, type Source, type Take, type Track, TRACK_FX, sendParam, mixDevice, outputOf, outputChoices, isTrackChain, MAX_SAMPLE_FRAMES, MAX_TRACKS } from '@wubl/engine';
import type { OutputInfo } from './audio/output.ts';
import { midiMap } from './midi-map.ts';
import { HeldNotes } from './held-notes.ts';
import { PushConnection, idlePush } from './push/connection.ts';
import type { Hello, ParamSpec } from '@wubl/protocol';
import { BLOCK, FROM_COPY_NOTE, SAMPLE_RATE, Studio, RenderError, chainLabel, type DeviceInfo, type LiveState, type Meters, type RenderDiagnostic } from './audio/studio.ts';
import { freezeTracks, laneEnd, trimSilence } from './audio/render-watch.ts';
import type { ModuleReport } from './audio/reports.ts';
import { BUNDLED_DEVICES } from './generated/devices.ts';
import { saveProject } from './persist.ts';
import { syncOpen } from './library.ts';
import { isNappletAddress, sha256Hex, verifyDevice } from '@wubl/host';
import { isLocalKind, LOCAL_PREFIX, loadAddressCopy, loadLocalModule, saveAddressCopy, saveLocalModule, type LocalModule } from './modules.ts';
import type { AddressCopy, SampleBytes } from './song-file.ts';
import type { BenchView } from './bench/view.ts';
import { clearTrack, deleteScene, dropClip, dropModule, dropScene, dropTrack, insertModule, insertScene, splitRegion, type ChainPos, addReturn, addTrack, deleteTrack, groupTracks, removeReturn, setOutput } from './edit.ts';
import { getSample, putSample } from './samples.ts';
import type { CtxMenu, DragView } from './ui/gesture.ts';
import { stripParams, type AutoParam } from './ui/param-label.ts';
import * as arr from './arrange.ts';
import { quantiseNotes, type QuantiseOptions } from './quantise.ts';
import { describeChange, historyRows, type HistoryRow, type Step } from './history.ts';
import { EditSession, sessionOf, type EditOptions } from './edit-session.ts';
import { AGENT_MODES, guardViolation, type AgentMode } from './agent/guard.ts';
import { decisionsNote, MAX_PENDING, touched, tryRevert, type Proposal, type ProposalStatus } from './agent/proposals.ts';
import { ToolError } from './agent/args.ts';
import type { Summary as EarsSummary } from './ears.ts';
import { withContext, withSlotShape, withStrip, resample, SAMPLE_RATE as STORE_RATE, type ProjectContext, type SlotPatch, type StripPatch } from '@wubl/engine';
import { AudioWork, type BounceOptions, type BounceResult, type EditResult, type Fail, type MapMode, type MapResult, type PlaceResult, type SliceResult, type StretchResult, type TakeOptions, type TakeRecord, type TakeState } from './audio-work.ts';
import type { EditOps } from './sample-edit.ts';
import type { Keymap } from '@wubl/engine';

/** The RECORD view's choices. */
export interface RecordSetup {
  readonly track: number | null;
  readonly slot: number | null;
  readonly start: 'song' | 'now';
  readonly countIn: number;
  readonly bars: number | null;
}
import { flattenTrack, stretchReady, type AudioPatch, type SliceMode } from './audio-clips.ts';
import { SoundWork } from './sound/studio.svelte.ts';
import type { Provenance, SampleInfo, SampleTags } from './samples.ts';

// ------------------------------------------------------------------ layout

/** One automation lane: a module (by device id) and one of its params. */
export type AutoSel = { device: string; param: string };
export type CentreView = 'groove' | 'timeline' | 'mix' | 'tracker' | 'record';
export type BottomView = 'roll' | 'steps' | 'tracker' | 'chain' | 'surface' | 'deck' | 'wave';
export type RightView = 'params' | 'inspect' | 'surface' | 'agent' | 'ears' | 'brief' | 'bench' | 'samples';
export type PaneId = 'left' | 'centre' | 'bottom' | 'right';

export interface Layout {
  readonly left: { readonly open: boolean };
  readonly centre: { readonly view: CentreView };
  /** `view: null` = AUTO: follows the selected track's editor. */
  readonly bottom: { readonly open: boolean; readonly view: BottomView | null; readonly max: boolean };
  /** `view: null` = AUTO: params when the track has a module, else inspect. */
  readonly right: { readonly open: boolean; readonly view: RightView | null };
}

export interface SurfaceSlotEntry { readonly el: HTMLElement; readonly pri: number; readonly id: string | null; readonly z: number }
import { firstPlacement, type ModuleWindow } from './windows.ts';
export { firstPlacement, type ModuleWindow };


/** Built-in layouts, in ⇧1… order. */
export const PRESETS: Readonly<Record<string, Layout>> = {
  COMPOSE: { left: { open: true }, centre: { view: 'groove' }, bottom: { open: true, view: null, max: false }, right: { open: true, view: null } },
  TRACK: { left: { open: false }, centre: { view: 'tracker' }, bottom: { open: false, view: null, max: false }, right: { open: true, view: 'params' } },
  ARRANGE: { left: { open: true }, centre: { view: 'timeline' }, bottom: { open: true, view: null, max: false }, right: { open: true, view: 'inspect' } },
  'MIX + DECK': { left: { open: false }, centre: { view: 'mix' }, bottom: { open: true, view: 'deck', max: false }, right: { open: false, view: null } },
  MIX: { left: { open: false }, centre: { view: 'mix' }, bottom: { open: true, view: 'chain', max: false }, right: { open: false, view: null } },
};
export const BUILTIN_PRESETS = Object.keys(PRESETS);
const LAYOUT_KEY = 'wubl.layouts';
const LOADED_KEY = 'wubl.loaded';

export interface TrackView {
  slot: number | null;
  startTick: number;
  queued: number | null | undefined;
  progress: number; // 0..1 through the playing clip
  /** Plays from its timeline lane, or GROOVE overrides it. */
  source: Source;
  /** A hand-back to the timeline is pending. */
  back: boolean;
}

/** Snap a song tick to a bar (or a beat with `fine`). */
export const snapTick = (t: number, fine = false) => { const g = fine ? PPQ : TICKS_PER_BAR; return Math.max(0, Math.round(t / g) * g); };

export interface LoadState { phase: 'checking' | 'ok' | 'fail'; msg: string; sub: string; role?: 'instrument' | 'effect' }
export interface LoadedModule { readonly address: string; readonly title: string; readonly role: 'instrument' | 'effect'; readonly color?: string; /** Arrived as bytes (`sha256:` kind), not by address. */ readonly local?: boolean }

/** What LOAD or the agent learns about a module it tried. */
export type InstallResult =
  | { readonly ok: true; readonly kind: string; readonly title: string; readonly role: 'instrument' | 'effect'; readonly track: number; readonly params: readonly { id: string; name: string; min: number; max: number }[]; readonly peak?: number }
  | { readonly ok: false; readonly reason: string; readonly compatible: boolean }

export const LAUNCH_QUANTA: readonly { ticks: number; label: string }[] = [
  { ticks: TICKS_PER_STEP, label: '1/16' }, { ticks: TICKS_PER_BAR / 4, label: '1/4' },
  { ticks: TICKS_PER_BAR, label: '1 BAR' }, { ticks: TICKS_PER_BAR * 2, label: '2 BARS' }, { ticks: TICKS_PER_BAR * 4, label: '4 BARS' },
];

/** Text that reaches the musician never says napplet: to them it is a module. */
export const say = (s: string) => s.replace(/napplets?/gi, (m) => (m.toLowerCase().endsWith('s') ? 'modules' : 'module'));

/** Which module instances run where, and which code each runs (a patched module keeps its id but changes kind). */
const deviceSig = (p: Project) => allChains(p).map((c) => [c.instrument, ...c.effects].map((d) => (d ? `${d.id}:${d.kind}` : '')).join(',')).join('|');
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** The one store. Project edits are immutable replacements, so the scheduler always sees a consistent snapshot. */

/** A freeze's tail after the track's last region (seconds): long enough for releases and effect tails, trimmed back to the last sound. */
const FREEZE_TAIL_S = 10;
/** A freeze that stalls, or finds a module still starting, tries once more before it gives up. */
const FREEZE_ATTEMPTS = 2;
/** Why a freeze failed, with the render's diagnostic (which module, which stage, how far it got) when it rendered. */
export type FreezeDiagnostic = RenderDiagnostic & {
  readonly operation: 'freeze';
  readonly track: number;
  readonly rendered_tracks: readonly number[];
  readonly attempts: number;
  readonly recovery: { readonly attempted: boolean; readonly live_engine_healthy: boolean; readonly not_running?: readonly string[]; readonly project_restored: true };
};
export type FreezeResult =
  | { ok: true; frames: number; rendered_tracks: number[]; attempts: number }
  | { ok: false; reason: string; diagnostic?: FreezeDiagnostic };

export class Store {
  project = $state.raw<Project>(null as unknown as Project);
  private epoch = $state(0);
  /** Changes when the open project is replaced, including undo/redo of a load. */
  get projectEpoch(): number { return this.epoch; }
  #track = $state(0);
  /** The selected track (0..7). Selecting one leaves a bus selected in MIX. */
  get track(): number { return this.#track; }
  set track(v: number) { this.#track = v; this.bus = null; }
  /** A bus selected in MIX (return A 8, return B 9, the master chain 10), or null when a track is. */
  bus = $state<number | null>(null);
  scene = $state(0);
  deviceSlot = $state(0);
  page = $state(0);
  octave = $state(4);
  velocity = $state(0.8);
  started = $state(false);
  private nativeMidiInputs = $state(0);
  webMidiInputs = $state(0);
  get midiInputs(): number { return this.nativeMidiInputs + this.webMidiInputs; }
  readonly push: PushConnection;
  pushView = $state.raw(idlePush());
  audioRunning = $state(false);
  audioError = $state('');
  /** Desktop: the audio engine is restarting after a failure (why), else ''. */
  audioRestarting = $state('');
  /** Where the sound goes (studio.output). */
  audioOutput = $state.raw<OutputInfo | null>(null);
  /** SETTINGS › Sound check: the clicks played and wubl asks, or they were not heard. */
  soundCheck = $state<'idle' | 'asked' | 'unheard'>('idle');
  status = $state('');
  /** Frame currently heard (output latency compensated), updated every animation frame. */
  frame = $state(0);
  meters = $state.raw<Meters>({ peaks: Array(RINGS).fill(0), master: [0, 0], starved: Array(RINGS).fill(0) });
  devices = $state.raw<DeviceInfo[]>([]);
  /** Changes when a module's performance report does (protocol 0.6): the module windows redraw from it. */
  reportsSeq = $state(0);
  tracks = $state.raw<TrackView[]>([]);
  tick = $state<number | null>(null);
  /** Song position heard (timeline), or null when stopped. */
  songTick = $state<number | null>(null);
  /** Where play starts from (song ticks). */
  cue = $state(0);
  /** The selected timeline region. */
  region = $state.raw<{ track: number; id: string } | null>(null);
  regionClipboard = $state.raw<Region | null>(null);
  /** Takes being recorded right now (drawn as growing regions). */
  openTakes = $state.raw<Take[]>([]);
  horizon = $state(40);
  liveMs = $state(0);
  xruns = $state(0);
  incPerSec = $state(0);
  playing = $state(false);
  /** Started by a clip launch: only GROOVE clips sound and the song is parked at the cue (see `joinSong`). */
  grooveOnly = $state(false);
  liveRender = $state(false);
  renderPercent = $state(0);
  renderEdited = $state(false);
  exportProgress = $state<number | null>(null);
  /** Live input (for sidechains): off until armed by a click, which asks for the microphone. */
  live = $state<LiveState>('off');
  liveLevel = $state(0);
  liveError = $state('');
  liveErrorName = $state('');

  // shell
  layout = $state.raw<Layout>(clone(PRESETS.COMPOSE!));
  preset = $state('COMPOSE');
  userPresets = $state.raw<Record<string, Layout>>({});
  focus = $state<PaneId>('centre');
  rec = $state(false);
  metronome = $state(false);
  overlay = $state(0);
  finder = $state(false);
  help = $state(false);
  undoCount = $state(0);
  redoCount = $state(0);
  /** The undo history as the browser shows it (oldest first, then what redo would bring back). */
  history = $state.raw<HistoryRow[]>([]);
  load = $state.raw<LoadState | null>(null);
  loaded = $state.raw<LoadedModule[]>([]);
  clipboard = $state.raw<Clip | null>(null);
  /** The open right-click menu (one at a time). */
  ctxMenu = $state.raw<CtxMenu | null>(null);
  /** What a drag in progress looks like: ghost, target, label. */
  dragView = $state.raw<DragView | null>(null);
  paramClipboard = $state.raw<{ kind: string; params: Record<string, number> } | null>(null);
  /** Pane key handlers: the focused pane gets keys first. `note` is the piano note for Z-row keys, else null. */
  readonly keyHandlers: Partial<Record<PaneId, (e: KeyboardEvent, note: number | null) => boolean>> = {};
  /**
   * Surface slots: places a module's own interface can appear. A slot shows one module (`id`) or whichever is
   * selected (`id` null); each module's single frame goes into its highest-priority slot on screen.
   */
  surfaceSlots = $state.raw<SurfaceSlotEntry[]>([]);
  /** Module windows floating over the studio, like a plugin's window: last is on top. */
  windows = $state.raw<ModuleWindow[]>([]);
  /** Modules whose chain card shows their own interface instead of encoders. */
  cardSurface = $state.raw<string[]>([]);

  // audio workflows (issue #25; the work is in audio-work.ts)
  /** Stored samples the BROWSER lists (stretched copies left out), newest first. Metadata only, never PCM. */
  samples = $state.raw<SampleInfo[]>([]);
  /** Bytes all stored samples use (stretched copies included) and the budget. */
  sampleUsage = $state.raw<{ used: number; budget: number }>({ used: 0, budget: 256 * 1024 * 1024 });
  /** The track armed for recording a take, or null. */
  armed = $state<number | null>(null);
  /** The take being recorded, or null. */
  take = $state.raw<TakeState | null>(null);
  /** Takes recorded this session (the RECORD view's list), oldest first. */
  takes = $state.raw<TakeRecord[]>([]);
  /** The RECORD view's choices: where to record (null: the armed or selected track), how to start, count-in, length. */
  recordSetup = $state.raw<RecordSetup>({ track: null, slot: null, start: 'song', countIn: 1, bars: null });
  /** The take the RECORD view shows after recording (a clip id), or null. */
  reviewTake = $state<string | null>(null);
  /** Clip id → 'rendering' while its stretch renders, or why it failed. Absent: idle. */
  stretching = $state.raw<Record<string, string>>({});
  /** The BOUNCE TO AUDIO dialog: what it opened on (⌘B, right-click › Bounce to audio…), or null when closed. */
  bounceDialog = $state.raw<{ hidden?: boolean; what: 'clip' | 'scene' | 'loop'; track: number; slot: number } | null>(null);
  /** Open the BOUNCE TO AUDIO dialog on a clip (default: the selection), or on its scene row / the loop. */
  openBounce(track = this.track, slot = this.scene, what?: 'clip' | 'scene' | 'loop'): void {
    if (this.renderBlocks()) return;
    this.bounceDialog = { what: what ?? (this.project.tracks[track]?.slots[slot] ? 'clip' : 'scene'), track, slot };
  }

  readonly studio: Studio;
  readonly audioWork: AudioWork;
  /** Sound commissioning (issue #69): generated candidates, providers, settings. */
  readonly sound: SoundWork;
  private saveTimer = 0;
  /** Whether the song on screen is kept in its project: saved, waiting for the autosave, or not a project (off). */
  saveState = $state<'saved' | 'pending' | 'off'>('pending');
  /** Settles when startup has identified the current project or storage has failed. */
  projectReady: Promise<void> = Promise.resolve();
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];
  private readonly projectReplacements = new WeakSet<Step>();
  /** Undo or a jump invalidates edits prepared against an earlier history position. */
  private historyPosition = 0;
  /** What the agent may change (agent/guard.ts): the musician's choice, kept in this browser. */
  agentMode = $state<AgentMode>(AGENT_MODES.find((m) => m === localStorage.getItem('wubl.agentMode')) ?? 'collaborate');
  /** The last render the agent (or the EARS pane) measured: what the EARS pane shows. */
  ears = $state.raw<EarsSummary | null>(null);
  /** A musician can leave EARS to edit, then return to cancel the same measurement. */
  earsJob = $state.raw<{ request: AbortController; label?: string } | null>(null);
  /** The module workbench's last result (a test, a profile, an analysis or a patch): what the BENCH pane shows. */
  bench = $state.raw<BenchView | null>(null);
  /** Track ids the agent may change in assist mode. */
  agentScope = $state.raw<string[]>([]);
  /** COLLABORATE mode: the agent's changes, each heard at once but kept only when the musician accepts it (agent/proposals.ts). */
  proposals = $state.raw<Proposal[]>([]);
  /** A proposal being auditioned without its change (A/B): the project as it is with the change, to come back to. */
  audition = $state.raw<{ id: number; withChange: Project } | null>(null);
  private proposalSeq = 0;
  /** Accept/reject decisions, newest last, so one click takes the last one back. */
  private decisions: { ids: number[]; was: ProposalStatus[]; undoAt: number | null }[] = [];
  decisionCount = $state(0);
  /** The proposal under the musician's pointer in the AGENT panel: its tracks are the ones highlighted. */
  proposalFocus = $state<number | null>(null);
  private coalesceKey = '';
  private readonly burst = { inst: '', at: 0, start: 0 };
  private coalesceAt = 0;
  private taps: number[] = [];
  private recHeld = new Map<string, { slot: number; clip: string; startTick: number; local: number; vel: number }>();

  constructor(project: Project, frames: HTMLElement) {
    this.project = project;
    this.studio = new Studio(project, frames);
    watchRender(this);
    this.push = new PushConnection(this, BUNDLED_DEVICES, view => { this.pushView = view; });
    this.audioWork = new AudioWork(this);
    this.sound = new SoundWork(this);
    // A module's own controls: everything it reports in one burst (a drag, a preset load) is one undo step.
    const surfaceEdit = (inst: string, update: (d: DeviceRef) => DeviceRef) => {
      const now = performance.now();
      if (inst !== this.burst.inst || now - this.burst.at > 300) this.burst.start = now;
      this.burst.inst = inst; this.burst.at = now;
      this.editRef(inst, update, `surface:${inst}:${this.burst.start}`);
    };
    // A groove-only run keeps going while an audio take records, even with no clip left playing.
    this.studio.scheduler.hold = () => this.take !== null;
    this.studio.onTorusGesture = (instance, before, changes) => {
      if (!this.rec || !changes.length) return;
      const track = this.project.tracks.findIndex(t => t.instrument?.id === instance);
      if (track < 0) return;
      const frame = this.audibleFrame();
      const scheduler = this.studio.scheduler;
      const tick = scheduler.tickAtFrame(frame);
      const { slot, startTick } = scheduler.trackAt(track, frame);
      if (tick === null || slot === null) { this.flash('Launch a clip to record Torus'); return; }
      const clip = this.project.tracks[track]?.slots[slot];
      if (!clip) return;
      const at = Math.max(0, Math.round(tick - startTick)) % clip.lengthTicks;
      const pattern = clip.torus ?? { initial: before.scene, mode: 'reset', events: [] };
      const events = [...pattern.events];
      if (!events.length && before.bodies.length) events.push({ ...before, tick: 0, id: newId('shot') });
      for (const change of changes) events.push({ ...change, id: newId('gesture'), tick: at });
      events.sort((a, b) => a.tick - b.tick);
      this.setClip(track, slot, { ...clip, torus: { ...pattern, events } }, 'torus:take:' + clip.id + ':' + startTick);
    };
    this.studio.onSurfaceState = (inst, state) => surfaceEdit(inst, (d) => ({ ...d, state }));
    this.studio.onSurfaceParam = (inst, id, v) => {
      surfaceEdit(inst, (d) => ({ ...d, params: { ...d.params, [id]: v } }));
      this.studio.scheduler.param(inst, id, v);
    };
    this.studio.onFromCopy = (title) => this.flash(`${title} ${FROM_COPY_NOTE}`);
    const nativeNotes = new HeldNotes<number>(this);
    this.studio.onMidi = (note, velocity, frame) => {
      const mapped = this.midiIn([velocity > 0 ? 0x90 : 0x80, note, velocity]); // desktop: notes only, channel 1
      if (!velocity) nativeNotes.release(note, frame);
      else if (!mapped) nativeNotes.press(note, note, velocity / 127, frame);
    };
    this.studio.subscribe(() => {
      this.audioError = this.studio.audioError;
      this.audioRestarting = this.studio.audioRestarting;
      this.audioOutput = this.studio.output;
      if (this.studio.audio.native) this.nativeMidiInputs = this.studio.midiInputs;
      this.meters = this.studio.meters;
      // Telemetry arrives ~50 times a second while playing: a new devices array each time re-ran everything that reads
      // it, on the thread that also has to keep the audio fed. Replace it only when a module's state changed.
      const infos = this.studio.deviceInfos();
      if (infos.length !== this.devices.length || infos.some((d, i) => {
        const prev = this.devices[i]!;
        return d.instanceId !== prev.instanceId || d.kind !== prev.kind || d.track !== prev.track || d.slot !== prev.slot
          || d.status !== prev.status || d.error !== prev.error || d.note !== prev.note || d.hello !== prev.hello;
      })) this.devices = infos.map((d) => ({ ...d }));
      this.reportsSeq = this.studio.reports.seq;
      this.horizon = this.studio.horizonLock ?? this.studio.horizonMs;
      this.liveMs = this.studio.liveLatencyMs;
      this.xruns = this.studio.xruns;
      this.incPerSec = this.studio.incPerSec;
      this.live = this.studio.live;
      this.liveLevel = this.studio.liveLevel;
      this.liveError = this.studio.liveError;
      this.liveErrorName = this.studio.liveErrorName;
      // The input went away (an error, released) mid-take: keep what arrived.
      if (this.take && this.live !== 'on') void this.stopTake(true);
    });
    try {
      this.userPresets = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}') as Record<string, Layout>;
      this.loaded = JSON.parse(localStorage.getItem(LOADED_KEY) ?? '[]') as LoadedModule[];
    } catch { /* corrupt prefs: start clean */ }
    const loop = () => {
      this.refreshTransport();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** Also called by the hardware feedback timer while animation frames are suspended. */
  refreshTransport(): void {
    const f = this.audibleFrame();
    this.frame = f;
    this.audioRunning = this.studio.audio.running;
    const s = this.studio.scheduler;
    this.playing = s.playing;
    this.grooveOnly = s.grooveOnly;
    this.tick = s.tickAtFrame(f);
    this.songTick = s.songTickAtFrame(f);
    // On the timeline the playhead moves but the clip launch state usually stays put. Publishing a new array
    // each frame wakes every cell in the open editor (7,200 for a 15-bar roll) on the audio dispatch thread.
    const prev = this.tracks;
    const tracks = this.project.tracks.map((t, i) => {
      const st = s.trackAt(i, f);
      const clip = st.slot !== null ? t.slots[st.slot] : null;
      const progress = clip && this.tick !== null ? (((this.tick - st.startTick) % clip.lengthTicks) + clip.lengthTicks) % clip.lengthTicks / clip.lengthTicks : 0;
      const v = prev[i];
      if (v && v.slot === st.slot && v.startTick === st.startTick && v.queued === st.queued
        && v.progress === progress && v.source === st.source && v.back === st.back) return v;
      return { ...st, progress };
    });
    if (tracks.length !== prev.length || tracks.some((t, i) => t !== prev[i])) this.tracks = tracks;
    this.syncRecording();
  }

  private audibleFrame(): number {
    return this.studio.audio.position();
  }

  async start(): Promise<void> {
    if (this.started) return;
    await this.studio.start();
    await this.studio.resume();
    this.started = true;
    this.status = 'loading modules';
    await this.studio.syncDevices();
    // A flash that came meanwhile (a song file opened while the modules load) stays up.
    if (this.status === 'loading modules') this.status = '';
    void this.push.start();
  }

  /** One raw MIDI message through MIDI learn and the person's mappings: true when it was used, so it isn't also played. */
  midiIn(data: ArrayLike<number>): boolean { return midiMap.handle(this, data); }

  // ---------------------------------------------------------------- timeline

  get arrangement(): Arrangement { return this.project.arrangement ?? emptyArrangement(); }
  get meter() { return meterMap(this.project.arrangement?.meter); }

  setMeter(bar: number, point?: MeterPoint): void {
    if (point && !validMeter(point)) return;
    this.editArrangement((a) => {
      const meter = (a.meter ?? []).filter((p) => p.bar !== bar);
      if (point) meter.push(point);
      if (!point && meter.length === (a.meter?.length ?? 0)) return a;
      return { ...a, meter: normalizeMeter(meter) };
    });
  }

  get hasTimeline(): boolean { return hasRegions(this.project.arrangement); }

  editArrangement(fn: (a: Arrangement) => Arrangement, coalesce?: string): void {
    this.edit((p) => {
      const a = p.arrangement ?? emptyArrangement(p.tracks.length);
      const next = fn(a);
      return next === a ? p : { ...p, arrangement: next };
    }, { coalesce });
  }

  private editLane(track: number, fn: (lane: readonly Region[]) => Region[], coalesce?: string): void {
    if (this.frozenGuard(track)) return;
    this.editArrangement((a) => ({ ...a, lanes: a.lanes.map((l, i) => (i === track ? fn(l) : l)) }), coalesce);
  }

  get selectedRegion(): Region | null {
    const r = this.region;
    return r ? this.arrangement.lanes[r.track]?.find((x) => x.id === r.id) ?? null : null;
  }

  /** Select a region: its track and slot become the selection, so the editors below open its clip. */
  selectRegion(track: number, id: string | null): void {
    if (id === null) { this.region = null; return; }
    const r = this.arrangement.lanes[track]?.find((x) => x.id === id);
    if (!r) return;
    if (this.track !== track) { this.deviceSlot = 0; this.page = 0; }
    this.track = track;
    if (!r.clip) this.scene = r.slot;
    this.region = { track, id };
  }

  /** The clip a region plays (the clip in its slot now). */
  regionClip(track: number, r: Pick<Region, 'clip' | 'slot'>): Clip | null { return r.clip ?? this.project.tracks[track]?.slots[r.slot] ?? null; }

  /** Place a clip directly on the timeline. It can be edited without taking a scene slot. */
  placeTimelineClip(track: number, at: number, clip: Clip): Region | null {
    if (this.frozenGuard(track) || !this.project.tracks[track] || this.project.tracks[track]?.group || clip.audio) return null;
    const r = { ...newRegion(0, at, clip.lengthTicks), clip };
    this.editLane(track, (l) => placeRegion(l, r));
    this.selectRegion(track, r.id);
    return r;
  }

  /**
   * Place the clip in `slot` of `track` at song tick `at`, for `length`
   * (default: the clip's own length). Selects the new region.
   */
  placeClip(track: number, slot: number, at: number, length?: number): boolean {
    if (this.frozenGuard(track)) return false;
    const clip = this.project.tracks[track]?.slots[slot];
    if (!clip) return false;
    const r = newRegion(slot, Math.max(0, at), Math.max(PPQ, length ?? clip.lengthTicks));
    this.editLane(track, (l) => placeRegion(l, r));
    this.selectRegion(track, r.id);
    return true;
  }

  /** Scene length on its own grid. The last bar may be partial. */
  sceneBars(row: number): number {
    return sceneLengthTicks(this.project, row) / sceneBarTicks(this.project, row) || 1;
  }

  /** Place a whole scene at `at` for `bars`: a region per track with a clip in the row, and a marker with the scene's name. */
  placeScene(row: number, at: number, bars?: number): boolean {
    const p = this.project;
    const longest = sceneLengthTicks(p, row);
    if (!longest) return false;
    const len = bars === undefined ? longest : this.meter.tick(this.meter.bar(at) + bars) - at;
    const name = p.scenes[row]?.name ?? `${row + 1}`;
    this.editArrangement((a) => ({
      ...a,
      lanes: a.lanes.map((l, i) => (p.tracks[i]?.slots[row] ? placeRegion(l, newRegion(row, at, len)) : l)),
      markers: [...a.markers.filter((m) => m.tick !== at), { tick: at, name }].sort((x, y) => x.tick - y.tick),
    }));
    return true;
  }

  /** Change a region (move, trim, re-point): the result wins over what it now covers. */
  updateRegion(track: number, id: string, fn: (r: Region) => Region, coalesce?: string): void {
    this.editLane(track, (l) => {
      const r = l.find((x) => x.id === id);
      if (!r) return l as Region[];
      const n = fn(r);
      if (n.lengthTicks <= 0 || n.startTick < 0) return l as Region[];
      return placeRegion(l, n);
    }, coalesce);
  }

  deleteRegion(track = this.region?.track, id = this.region?.id): void {
    if (track === undefined || !id) return;
    this.editLane(track, (l) => l.filter((r) => r.id !== id));
    if (this.region?.id === id) this.region = null;
  }

  /** ⌘D: a copy right after the region. */
  duplicateRegion(): void {
    const r = this.selectedRegion;
    const t = this.region?.track;
    if (!r || t === undefined) return;
    const copy = { ...r, id: newId('rgn'), startTick: regionEnd(r) };
    this.editLane(t, (l) => placeRegion(l, copy));
    this.selectRegion(t, copy.id);
  }

  copyRegion(): void { const r = this.selectedRegion; if (r) { this.regionClipboard = r; this.flash('copied region'); } }
  cutRegion(): void { this.copyRegion(); if (this.regionClipboard) this.deleteRegion(); }
  /** Paste the copied region on the selected track at the cue. */
  pasteRegion(): void {
    const r = this.regionClipboard;
    if (!r) return;
    if (this.selectedTrack.group) { this.flash('a group has no clips'); return; }
    if (!r.clip && !this.project.tracks[this.track]?.slots[r.slot]) { this.flash(`slot ${r.slot + 1} of ${this.selectedTrack.name} is empty`); return; }
    const copy = { ...r, id: newId('rgn'), startTick: this.cue };
    this.editLane(this.track, (l) => placeRegion(l, copy));
    this.selectRegion(this.track, copy.id);
  }

  setLoop(fn: (l: Loop) => Loop, coalesce?: string): void {
    this.editArrangement((a) => {
      const n = fn(a.loop);
      if (n.endTick <= n.startTick || n.startTick < 0) return a;
      return n.startTick === a.loop.startTick && n.endTick === a.loop.endTick && n.on === a.loop.on ? a : { ...a, loop: n };
    }, coalesce);
  }
  toggleLoop(): void { this.setLoop((l) => ({ ...l, on: !l.on })); }
  /** L: loop the selected region (whole bars around it), else toggle the brace. */
  loopSelection(): void {
    const r = this.selectedRegion;
    if (!r) { this.toggleLoop(); return; }
    const bar = Math.floor(this.meter.bar(r.startTick));
    const a = this.meter.tick(bar);
    const b = this.meter.tick(Math.max(bar + 1, Math.ceil(this.meter.bar(regionEnd(r)))));
    const l = this.arrangement.loop;
    this.setLoop(() => ({ startTick: a, endTick: b, on: !(l.on && l.startTick === a && l.endTick === b) }));
  }

  addMarker(tick: number, name = `BAR ${Math.floor(this.meter.bar(tick))}`): void {
    this.editArrangement((a) => ({ ...a, markers: [...a.markers.filter((m) => m.tick !== tick), { tick, name }].sort((x, y) => x.tick - y.tick) }));
  }
  removeMarker(tick: number): void { this.editArrangement((a) => ({ ...a, markers: a.markers.filter((m) => m.tick !== tick) })); }

  // Tempo points, automation lanes, scene follow (the pure edits are in arrange.ts).
  tempoAt(tick: number): number { return arr.tempoAtTick(this.project.arrangement, this.project.bpm, tick); }
  addTempo(tick: number, bpm = this.tempoAt(tick)): void { this.editArrangement((a) => arr.addTempo(a, tick, bpm)); }
  moveTempo(from: number, to: number): void { this.editArrangement((a) => arr.moveTempo(a, from, to)); }
  setTempo(tick: number, bpm: number): void { this.editArrangement((a) => arr.setTempo(a, tick, bpm)); }
  setTempoRamp(tick: number, ramp: number): void { this.editArrangement((a) => arr.setTempoRamp(a, tick, ramp)); }
  removeTempo(tick: number): void { this.editArrangement((a) => arr.removeTempo(a, tick)); }
  setAutomation(device: string, param: string, points: readonly AutoPoint[]): void { this.editArrangement((a) => arr.setAutomation(a, device, param, points)); }
  addAutoPoint(device: string, param: string, p: AutoPoint): void { this.editArrangement((a) => arr.addAutoPoint(a, device, param, p)); }
  moveAutoPoint(device: string, param: string, from: number, to: AutoPoint): void { this.editArrangement((a) => arr.moveAutoPoint(a, device, param, from, to)); }
  removeAutoPoint(device: string, param: string, tick: number): void { this.editArrangement((a) => arr.removeAutoPoint(a, device, param, tick)); }
  clearAutomation(device: string, param: string): void { this.editArrangement((a) => arr.clearAutomation(a, device, param)); }
  setSceneFollow(row: number, follow: SceneFollow | null): void { this.edit((p) => arr.setSceneFollow(p, row, follow)); }

  /** UI only: the automation lanes each track shows (by track id), top to bottom, each a (module, param). A track
   * with no lane open has no key (never an empty list). */
  autoShown = $state.raw<Record<string, AutoSel[]>>({});
  /** UI only: the timeline's zoom (px per bar, track height; null = fit the pane), whether it follows the playhead,
   * and where it was scrolled, kept across view switches. Never in the project or undo. */
  timelineZoom = $state<{ barPx: number | null; trackH: number | null; follow: boolean }>({ barPx: null, trackH: null, follow: true });
  timelineScroll = { left: 0, top: 0 };
  /** Every param a track's modules declare, then (with `strip`) its strip's (fader, pan, a send per return), for the lane picker. */
  automatable(i: number, strip = false): AutoParam[] {
    const t = this.project.tracks[i];
    if (!t) return [];
    return [...[t.instrument, ...t.effects].filter((d): d is DeviceRef => !!d).flatMap((d) => {
      const h = this.hello(d);
      const module = (h?.name ?? BUNDLED_DEVICES.find((x) => x.id === d.kind)?.title ?? 'module').toLowerCase();
      return (h?.params ?? []).map((s) => ({ device: d.id, param: s.id, module, name: s.name, min: s.min, max: s.max, def: s.default }));
    }), ...(strip ? stripParams(t.id, t, returnsOf(this.project), t.sends ?? []) : [])];
  }
  /** A track's lanes with points, in the order the arrangement keeps them. */
  private automatedOf(i: number): AutoSel[] {
    return arr.trackLanes(this.project, i).filter((l) => l.points.length > 0).map((l) => ({ device: l.device, param: l.param }));
  }
  /** The lane a track opens on: its first automated param, else its first param. */
  private firstLane(i: number): AutoSel | null {
    const lane = this.automatedOf(i)[0];
    const first = this.automatable(i, true)[0];
    return lane ?? (first ? { device: first.device, param: first.param } : null);
  }
  private setLanes(i: number, lanes: readonly AutoSel[]): void {
    const t = this.project.tracks[i];
    if (!t) return;
    const seen = new Set<string>();
    const list = lanes.filter((l) => { const k = `${l.device}\u0000${l.param}`; if (seen.has(k)) return false; seen.add(k); return true; });
    const { [t.id]: _, ...rest } = this.autoShown;
    this.autoShown = list.length ? { ...rest, [t.id]: list } : rest;
  }
  /** The lanes a track shows (empty when none). */
  lanesOf(i: number): readonly AutoSel[] { return this.autoShown[this.project.tracks[i]?.id ?? ''] ?? []; }
  /** Whether a track shows the lane for (module, param). */
  laneShown(i: number, sel: AutoSel): boolean { return this.lanesOf(i).some((l) => l.device === sel.device && l.param === sel.param); }
  /** Open (or close) a track's automation. With no pick, opening shows its first automated param (else its first
   * param) and closing hides every lane it shows. With a pick, opening adds that lane under the ones already open. */
  showAutomation(i: number, on = !this.autoShown[this.project.tracks[i]?.id ?? ''], pick?: AutoSel): void {
    const t = this.project.tracks[i];
    if (!t) return;
    if (!on) { this.setLanes(i, []); return; }
    const cur = this.lanesOf(i);
    const sel = pick ?? (cur.length ? null : this.firstLane(i));
    if (!sel) { if (!cur.length) this.flash(`${t.name} has no module to automate`); return; }
    this.setLanes(i, [...cur, sel]);
  }
  /** Point one lane at another param (the picker): it keeps its place; if that param already has a lane, the two merge. */
  swapAutoLane(i: number, from: AutoSel, to: AutoSel): void {
    const cur = this.lanesOf(i);
    const at = cur.findIndex((l) => l.device === from.device && l.param === from.param);
    if (at < 0) { this.setLanes(i, [...cur, to]); return; }
    this.setLanes(i, cur.map((l, k) => (k === at ? to : l)));
  }
  /** Hide one lane (the others stay). */
  hideAutoLane(i: number, sel: AutoSel): void { this.setLanes(i, this.lanesOf(i).filter((l) => !(l.device === sel.device && l.param === sel.param))); }
  /** Show or hide one lane. */
  toggleAutoLane(i: number, sel: AutoSel): void { if (this.laneShown(i, sel)) this.hideAutoLane(i, sel); else this.setLanes(i, [...this.lanesOf(i), sel]); }
  /** Keep only this lane on its track. */
  onlyAutoLane(i: number, sel: AutoSel): void { this.setLanes(i, [sel]); }
  /** How many of a track's params have automation points (shown or not). */
  autoCount(i: number): number { return arr.trackLanes(this.project, i).filter((l) => l.points.length > 0).length; }
  /** Whether a track shows a lane for every param it automates (and at least one). */
  allAutomatedShown(i: number): boolean {
    const a = this.automatedOf(i);
    return a.length > 0 && a.every((l) => this.laneShown(i, l));
  }
  /** Show a lane for every param a track automates, under the lanes it already shows; or hide all its lanes.
   * With no track: every track (tracks with no automation keep what they show). */
  showAutomated(i: number | null, on = true): void {
    if (i === null) {
      if (!on) { this.autoShown = {}; return; }
      let any = false;
      this.project.tracks.forEach((_, k) => { const a = this.automatedOf(k); if (a.length) { any = true; this.setLanes(k, [...this.lanesOf(k), ...a]); } });
      if (!any) this.flash('nothing is automated yet');
      return;
    }
    if (!on) { this.setLanes(i, []); return; }
    const a = this.automatedOf(i);
    if (!a.length) { this.flash(`${this.project.tracks[i]?.name ?? 'this track'} has no automation yet`); return; }
    this.setLanes(i, [...this.lanesOf(i), ...a]);
  }
  /** Whether every automated param on every track has its lane shown (and something is automated). */
  get everyAutomatedShown(): boolean {
    const ts = this.project.tracks.map((_, i) => i).filter((i) => this.autoCount(i) > 0);
    return ts.length > 0 && ts.every((i) => this.allAutomatedShown(i));
  }
  /** Whether any track shows an automation lane. */
  get anyAutoShown(): boolean { return this.project.tracks.some((t) => !!this.autoShown[t.id]); }
  /** Whether every track with a module shows a lane (cheap: no module lookups, it is read while drawing). */
  get allAutoShown(): boolean {
    const can = this.project.tracks.filter((t) => !!t.instrument || t.effects.some(Boolean));
    return can.length > 0 && can.every((t) => !!this.autoShown[t.id]);
  }
  /** Open a lane on every track (each keeps the lanes it shows, else opens its first automated param, else its first
   * param), or close them all. Tracks with nothing to automate are skipped quietly. With no argument it toggles: all
   * shown → hide them all, otherwise show them all (and if that would open nothing new, hide them all). */
  showAllAutomation(on?: boolean): void {
    if (on === false || (on === undefined && this.allAutoShown)) { this.autoShown = {}; return; }
    const next: Record<string, AutoSel[]> = {};
    this.project.tracks.forEach((t, i) => {
      const cur = this.autoShown[t.id];
      const sel = cur ? null : this.firstLane(i);
      if (cur) next[t.id] = cur;
      else if (sel) next[t.id] = [sel];
    });
    if (!Object.keys(next).length) { this.flash('no track has a module to automate'); return; }
    if (on === undefined && Object.keys(next).length === Object.keys(this.autoShown).length) { this.autoShown = {}; return; }
    this.autoShown = next;
  }

  /** Set where play starts, without moving playback. */
  setCue(song: number): void {
    const t = Math.max(0, Math.round(song));
    this.cue = t;
    this.studio.scheduler.cue = t;
  }

  /** Move the song position (playing: on the next launch quantum; stopped: where play starts). */
  seek(song: number): void {
    const t = Math.max(0, Math.round(song));
    this.cue = t;
    this.studio.scheduler.cue = t;
    this.studio.scheduler.seek(t);
  }

  /** ↩: every track a GROOVE launch took over plays its timeline again (or one track). */
  backToTimeline(track?: number): void { if (this.renderBlocks()) return; void this.studio.resume(); this.studio.scheduler.backToTimeline(track); }

  /** Groove-only: bring the song in from the cue on the next launch quantum, under the clips playing. */
  joinSong(): void { if (this.renderBlocks()) return; void this.studio.resume(); this.studio.scheduler.joinSong(); }

  get overridden(): number { return this.tracks.filter((t) => t.source === 'session' && !t.back).length; }

  /** Keep the scheduler's record arm in step with ●, and write what it recorded into the timeline. */
  private syncRecording(): void {
    const s = this.studio.scheduler;
    if (this.liveRender) return;
    if (s.recording !== this.rec) s.setRecording(this.rec);
    const { takes, marks } = s.drainTakes();
    if (takes.length || marks.length) {
      const p = this.project;
      this.editArrangement((a) => ({
        ...a,
        lanes: a.lanes.map((l, i) => takes.filter((k) => k.track === i).reduce<Region[]>((acc, k) => placeRegion(acc, newRegion(k.slot, k.startTick, k.lengthTicks, k.offsetTicks)), [...l])),
        markers: [...a.markers.filter((m) => !marks.some((k) => k.tick === m.tick)), ...marks.map((k) => ({ tick: k.tick, name: p.scenes[k.row]?.name ?? `${k.row + 1}` }))].sort((x, y) => x.tick - y.tick),
      }), 'jam');
    }
    const t = this.tick;
    const open = s.recording && t !== null ? s.openTakes(t) : [];
    if (open.length || this.openTakes.length) this.openTakes = open;
  }

  // ---------------------------------------------------------------- edits + history

  /**
   * Every project change goes through here. `coalesce` merges a burst of edits with the same key
   * (an encoder drag) into one undo step.
   */
  edit(fn: (p: Project) => Project, opts: { devices?: boolean; coalesce?: string; history?: boolean; label?: string } = {}): void {
    const txn = sessionOf(this);
    txn?.checkPosition(this.historyPosition);
    // A/B is temporary. Establish the real history base before applying a lasting edit.
    if (this.audition && opts.history !== false) this.endAudition();
    const prev = this.project;
    const next = fn(prev);
    if (next === prev) return;
    if (txn?.actor === 'agent') {
      const why = guardViolation(prev, next, { mode: this.agentMode, scope: this.agentScope });
      if (why) throw new ToolError(why);
    }
    if (opts.history !== false) this.recordEdit(next, opts);
    this.apply(next, opts.devices || deviceSig(prev) !== deviceSig(next));
  }

  /** A transaction merges only with its own latest step. A gesture lasts until release. */
  private recordEdit(next: Project, opts: { coalesce?: string; label?: string }): void {
    const txn = sessionOf(this);
    const now = performance.now();
    const last = this.undoStack.at(-1);
    const key = txn ? '' : opts.coalesce ?? '';
    const merge = txn ? !txn.closed && txn.step === last
      : key && key === this.coalesceKey && (now - this.coalesceAt < 800 || key.startsWith('gesture:'));
    const before = merge && last ? last.before : this.project;
    const label = txn?.label ?? opts.label ?? this.label(before, next);
    if (merge && last) {
      last.after = next;
      last.label = label;
    } else {
      const step: Step = { before, after: next, label, actor: txn?.actor ?? 'you', at: Date.now() };
      this.undoStack.push(step);
      const displaced = this.undoStack.length > 200 ? this.undoStack.shift() : undefined;
      txn?.add(step, this.redoStack, displaced);
    }
    this.coalesceKey = key;
    this.coalesceAt = now;
    this.redoStack = [];
    this.syncHistory();
  }

  private label(a: Project, b: Project): string {
    return describeChange(a, b, (d) => (this.hello(d)?.name ?? BUNDLED_DEVICES.find((x) => x.id === d.kind)?.title ?? this.loaded.find((m) => m.address === d.kind)?.title ?? 'module').toLowerCase());
  }

  private syncHistory(): void {
    this.undoCount = this.undoStack.length;
    this.redoCount = this.redoStack.length;
    this.history = historyRows(this.undoStack, this.redoStack);
  }

  /** Only edits through the callback's handle join this call. The UI keeps its own store. */
  async transact<T>(fn: (writer: Store) => T | Promise<T>, opts: EditOptions = {}): Promise<T> {
    const parent = sessionOf(this);
    if (parent && !parent.closed) return await fn(this);
    const call = new EditSession(this, opts, this.historyPosition);
    try {
      return await fn(call.handle);
    } catch (error) {
      if (!opts.atomic || !call.step) throw error;
      const result = call.rollback(this.undoStack, this.redoStack, error);
      this.undoStack = result.undo;
      this.redoStack = result.redo;
      if (this.project !== result.project) this.settle(this.project, result.project);
      this.syncHistory();
      throw result.error;
    } finally {
      call.closed = true;
    }
  }

  private apply(next: Project, devices: boolean): void {
    const prev = this.project;
    if (this.liveRender && !this.renderEdited) this.renderEdited = soundChanged(prev, next);
    this.project = next;
    if (prev) this.followReorder(prev, next);
    this.studio.setProject(next);
    if (devices) void this.studio.syncDevices();
    // Warped clips whose stretch is missing or for another tempo re-render (debounced, kept out of the history).
    (sessionOf(this)?.store ?? this).audioWork?.projectChanged();
    clearTimeout(this.saveTimer);
    if (this.saveState !== 'off') this.saveState = 'pending';
    this.saveTimer = window.setTimeout(() => {
      void saveProject(this.project);
      void syncOpen(this.project).then((kept) => { this.saveState = kept ? 'saved' : 'off'; });
    }, 400);
  }

  /**
   * Tracks and scene rows can be moved (drags, menus, and their undo). The scheduler keeps play state by
   * position, so tell it where each one went: a playing clip keeps playing on its own track, from its own row.
   */
  private followReorder(prev: Project, next: Project): void {
    if (prev.tracks === next.tracks && prev.scenes === next.scenes) return;
    const from = next.tracks.map((t) => prev.tracks.findIndex((x) => x.id === t.id));
    if (from.length !== prev.tracks.length || from.some((j, i) => j !== i)) this.studio.scheduler.reorderTracks(from);
    if (prev.scenes !== next.scenes) {
      const to = prev.scenes.map((sc, r) => {
        const k = next.scenes.indexOf(sc);
        // Replaced in place (a rename) is the same row.
        return k >= 0 ? k : next.scenes[r] && !prev.scenes.includes(next.scenes[r]!) ? r : -1;
      });
      if (to.some((k, r) => k !== r)) this.studio.scheduler.remapRows(to);
    }
  }

  /** Replace the project without history (load, new, demo): the old song is one undo away. */
  replaceProject(p: Project): void {
    const prev = this.project;
    this.studio.scheduler.stop();
    this.studio.scheduler.panic();
    this.studio.scheduler.backToTimeline();
    this.edit(() => p, { devices: true });
    if (this.project !== prev) {
      this.epoch++;
      this.recHeld.clear();
      const step = this.undoStack.at(-1);
      if (step) this.projectReplacements.add(step);
    }
    this.studio.scheduler.setBpm(p.bpm);
    this.track = 0; this.scene = 0; this.deviceSlot = 0; this.page = 0;
    this.region = null;
    this.seek(0);
  }

  /**
   * Keep what came with a song file, before the song goes on screen (mounting and the sampler read from the
   * stores): modules written here join the LOAD list; samples go into the sample store, and any it refuses (it is
   * full) are returned; copies of modules loaded by address are kept for when the address can't be reached.
   */
  async keepSongParts(p: Project, parts: { modules?: ReadonlyMap<string, LocalModule>; samples?: ReadonlyMap<string, SampleBytes>; addresses?: ReadonlyMap<string, AddressCopy> } = {}): Promise<{ refused: string[] }> {
    const instruments = new Set(allChains(p, { frozen: true }).map((c) => c.instrument?.kind));
    for (const [kind, m] of parts.modules ?? []) {
      await saveLocalModule(kind, m);
      this.remember({ address: kind, title: m.title, role: instruments.has(kind) ? 'instrument' : 'effect', local: true }, m.parent);
    }
    const refused: string[] = [];
    for (const [id, x] of parts.samples ?? []) {
      const r = await putSample(x.pcm, x.name, { id, ...(x.about ? { about: x.about as SampleTags } : {}), ...(x.generated ? { generated: x.generated as Provenance } : {}), ...(x.editOf ? { editOf: x.editOf } : {}) });
      if (!r.ok) refused.push(r.reason);
    }
    for (const [address, c] of parts.addresses ?? []) {
      // A copy that does not verify never replaces a kept one (it is kept only when there is none, so the module
      // can say why it was refused); it is verified again before it is ever mounted or saved.
      const ok = await verifyDevice(address, c).then(() => true, () => false);
      if (ok || !(await loadAddressCopy(address))) await saveAddressCopy(address, c);
    }
    return { refused };
  }

  undo(): void { this.goto(this.undoStack.length - 1); }
  redo(): void { this.goto(this.undoStack.length + 1); }

  /**
   * Jump to a point in history: `n` steps applied (0 = before the first remembered step). Every step between
   * moves across in one go, and the modules hear only the net change.
   */
  goto(n: number): void {
    this.endAudition();
    const total = this.undoStack.length + this.redoStack.length;
    const to = Math.max(0, Math.min(total, Math.round(n)));
    if (to === this.undoStack.length) return;
    const prev = this.project;
    const keep = { undo: [...this.undoStack], redo: [...this.redoStack] };
    while (this.undoStack.length > to) this.redoStack.push(this.undoStack.pop()!);
    while (this.undoStack.length < to) this.undoStack.push(this.redoStack.pop()!);
    const p = this.undoStack.length ? this.undoStack[this.undoStack.length - 1]!.after : this.redoStack[this.redoStack.length - 1]!.before;
    // An agent's undo is an edit like any other: it may not reach what is locked or outside its mode.
    const txn = sessionOf(this);
    if (txn?.actor === 'agent') {
      const why = guardViolation(prev, p, { mode: this.agentMode, scope: this.agentScope });
      if (why) { this.undoStack = keep.undo; this.redoStack = keep.redo; throw new ToolError(`that undo would ${why.replace(/^the /, 'change what ')}`); }
    }
    txn?.moved(prev, p);
    this.historyPosition++;
    const moved = to < keep.undo.length ? keep.undo.slice(to) : keep.redo.slice(-(to - keep.undo.length));
    if (moved.some((step) => this.projectReplacements.has(step))) {
      this.epoch++;
      this.recHeld.clear();
    }
    this.coalesceKey = '';
    this.settle(prev, p);
    this.syncHistory();
  }

  /** Every project the undo and redo history holds (their samples count as in use). */
  historyProjects(): Project[] {
    const out = new Set<Project>();
    for (const st of [...this.undoStack, ...this.redoStack]) { out.add(st.before); out.add(st.after); }
    return [...out];
  }

  /** Replace the whole project (a variant) as one step, as undo does: the modules hear every param that changed. */
  swapProject(fn: (p: Project) => Project, opts: { label?: string; history?: boolean } = {}): void {
    const prev = this.project;
    this.edit(fn, { ...opts, devices: true });
    if (this.project !== prev) this.settle(prev, this.project);
  }

  /** Name the open transaction's undo step (a batch's label). Outside a transaction it does nothing. */
  labelStep(label: string): void {
    const txn = sessionOf(this);
    if (!txn || txn.closed) return;
    txn.label = label;
    if (txn.step) { txn.step.label = label; this.syncHistory(); }
  }

  // ---------------------------------------------------------------- proposals (COLLABORATE mode)

  /** Pending proposals: in COLLABORATE mode the agent stops and asks once MAX_PENDING wait. */
  get pendingProposals(): Proposal[] { return this.proposals.filter((p) => p.status === 'pending'); }

  /** Track ids to highlight: the focused proposal's, else every pending proposal's. */
  get proposedTracks(): Set<string> {
    const f = this.proposals.find((p) => p.id === this.proposalFocus && p.status === 'pending');
    return new Set((f ? [f] : this.pendingProposals).flatMap((p) => p.tracks));
  }

  /** Why the agent may not make another change now, or null. */
  proposalBlock(): string | null {
    if (this.agentMode !== 'collaborate') return null;
    if (this.audition) return 'the musician is auditioning one of your proposals (A/B): wait until they finish';
    const n = this.pendingProposals.length;
    return n >= MAX_PENDING ? `${n} of your changes wait for the musician to accept or reject (COLLABORATE mode). Stop here: summarise them and ask; carry on once they have decided.` : null;
  }

  /** Record what one agent tool call changed as a proposal (COLLABORATE mode). */
  recordProposal(tool: string, input: unknown): Proposal | null {
    const txn = sessionOf(this);
    if (!txn || this.agentMode !== 'collaborate') return null;
    const after = this.project;
    const before = txn.before(after, this.undoStack);
    if (before === after) return null;
    const { tracks, parts } = touched(before, after);
    if (!tracks.length && !parts.length && JSON.stringify(before) === JSON.stringify(after)) return null;
    const label = txn.step?.label ?? tool;
    const p: Proposal = { id: ++this.proposalSeq, tool, input, label, before, after, tracks, parts, status: 'pending' };
    this.proposals = [...this.proposals.slice(-99), p];
    return p;
  }

  /** Keep proposals (they are already in the project). */
  acceptProposals(ids: readonly number[]): void {
    const list = this.proposals.filter((p) => ids.includes(p.id) && p.status === 'pending');
    if (!list.length) return;
    this.endAudition();
    this.decisions.push({ ids: list.map((p) => p.id), was: list.map((p) => p.status), undoAt: null });
    this.setStatus(list.map((p) => p.id), 'accepted');
  }

  /**
   * Take proposals back out, newest first, as one undo step. A proposal a later pending change built on can't go on
   * its own: the reason comes back and nothing changes.
   */
  async rejectProposals(ids: readonly number[]): Promise<string | null> {
    const list = this.proposals.filter((p) => ids.includes(p.id) && p.status === 'pending').reverse();
    if (!list.length) return null;
    this.endAudition();
    let project = this.project;
    for (const p of list) {
      const r = tryRevert(project, p);
      if ('conflict' in r) return `can't reject "${p.label}" on its own: a later change builds on it (${r.conflict}); reject that one first`;
      project = r.project;
    }
    const at = this.undoCount;
    await this.transact(writer => writer.swapProject(() => project, { label: list.length > 1 ? `reject ${list.length} proposals` : `reject: ${list[0]!.label}` }), { actor: 'you' });
    this.decisions.push({ ids: list.map((p) => p.id), was: list.map((p) => p.status), undoAt: this.undoCount > at ? this.undoCount : null });
    this.setStatus(list.map((p) => p.id), 'rejected');
    return null;
  }

  /** Take back the last accept or reject: a rejected change comes back into the project. */
  undoDecision(): void {
    const d = this.decisions.pop();
    if (!d) return;
    this.endAudition();
    if (d.undoAt !== null && this.undoCount === d.undoAt) this.undo();
    else if (d.undoAt !== null) {
      // Edits came after the reject: put the changes back the same way they were taken out.
      let project = this.project;
      for (const id of [...d.ids].reverse()) {
        const p = this.proposals.find((x) => x.id === id);
        if (!p) continue;
        const r = tryRevert(project, { before: p.after, after: p.before });
        if ('conflict' in r) { this.decisions.push(d); return; }
        project = r.project;
      }
      this.swapProject(() => project, { label: 'undo reject' });
    }
    this.proposals = this.proposals.map((p) => {
      const i = d.ids.indexOf(p.id);
      return i < 0 ? p : { ...p, status: d.was[i]!, told: false };
    });
    this.decisionCount = this.decisions.length;
  }

  /** A/B: hear the project without one pending proposal's change, then with it again. */
  toggleAudition(id: number): string | null {
    if (this.audition) {
      const back = this.audition;
      this.endAudition();
      if (back.id === id) return null;
    }
    const p = this.proposals.find((x) => x.id === id && x.status === 'pending');
    if (!p) return null;
    const r = tryRevert(this.project, p);
    if ('conflict' in r) return 'a later change builds on this one: audition that first';
    const withChange = this.project;
    this.swapProject(() => r.project, { history: false });
    this.audition = { id, withChange };
    return null;
  }

  endAudition(): void {
    const a = this.audition;
    if (!a) return;
    this.audition = null;
    this.swapProject(() => a.withChange, { history: false });
  }

  /** What the musician decided since the agent last heard, once (the next turn's context and the proposals tool). */
  takeDecisionsNote(): string | null {
    const note = decisionsNote(this.proposals);
    if (note) this.proposals = this.proposals.map((p) => (p.status !== 'pending' && !p.told ? { ...p, told: true } : p));
    return note;
  }

  private setStatus(ids: readonly number[], status: ProposalStatus): void {
    this.proposals = this.proposals.map((p) => (ids.includes(p.id) ? { ...p, status, told: false } : p));
    this.decisionCount = this.decisions.length;
  }

  /** Pick what the agent may do (agent/guard.ts). Assist starts on the selected track when none is picked. */
  setAgentMode(mode: AgentMode): void {
    this.agentMode = mode;
    localStorage.setItem('wubl.agentMode', mode);
    if (mode === 'assist' && !this.agentScope.length) {
      const t = this.project.tracks[this.track];
      if (t) this.agentScope = [t.id];
    }
  }

  /** Add or remove a track from what the agent may change in assist mode. */
  toggleAgentScope(trackId: string): void {
    this.agentScope = this.agentScope.includes(trackId) ? this.agentScope.filter((x) => x !== trackId) : [...this.agentScope, trackId];
  }

  /** Change the creative context (brief, notes, sections, locks, variants) as one undo step. */
  editContext(fn: (c: ProjectContext) => ProjectContext, label: string): void {
    this.edit((p) => withContext(p, fn), { label });
  }

  /** Lock (or unlock) a track, clip, module, `<module>:<param>`, or tempo / arrangement / brief / info from agents. */
  setLock(id: string, on: boolean): void {
    const has = (this.project.context?.locks ?? []).includes(id);
    if (has === on) return;
    this.editContext((c) => ({ ...c, locks: on ? [...(c.locks ?? []), id] : (c.locks ?? []).filter((x) => x !== id) }), on ? 'lock from agents' : 'unlock');
  }

  isLocked(id: string | null | undefined): boolean { return !!id && (this.project.context?.locks ?? []).includes(id); }

  /** Forget the history (a fresh session); the project stays. */
  clearHistory(): void { this.historyPosition++; this.undoStack = []; this.redoStack = []; this.coalesceKey = ''; this.syncHistory(); }

  private settle(prev: Project, p: Project): void {
    this.apply(p, deviceSig(prev) !== deviceSig(p));
    if (p.bpm !== prev.bpm) this.studio.scheduler.setBpm(p.bpm);
    // Params live in the modules too: re-send every value that changed.
    const before = new Map<string, DeviceRef>();
    for (const t of prev.tracks) for (const d of [t.instrument, ...t.effects]) if (d) before.set(d.id, d);
    for (const t of p.tracks) for (const d of [t.instrument, ...t.effects]) {
      if (!d) continue;
      const old = before.get(d.id);
      if (!old) continue;
      if (old.state !== d.state) {
        this.studio.restoreState({ ...d, state: d.state ?? '' });
        continue;
      }
      for (const [k, v] of Object.entries(d.params)) if (old.params[k] !== v) this.studio.scheduler.param(d.id, k, v);
      const hello = this.hello(d);
      for (const k of Object.keys(old.params)) if (!(k in d.params)) { const spec = hello?.params.find((s) => s.id === k); if (spec) this.studio.scheduler.param(d.id, k, spec.default); }
    }
    if (this.track >= this.project.tracks.length) this.track = Math.max(0, this.project.tracks.length - 1);
    if (this.region && !this.selectedRegion) this.region = null;
  }

  editTrack(i: number, fn: (t: Track) => Track, opts: { devices?: boolean; coalesce?: string } = {}): void {
    this.edit((p) => ({ ...p, tracks: p.tracks.map((t, j) => (j === i ? fn(t) : t)) }), opts);
  }

  setClip(track: number, slot: number, clip: Clip | null, coalesce?: string): void {
    if (this.frozenGuard(track)) return;
    if (clip && this.project.tracks[track]?.group) { this.flash('a group has no clips: it mixes the tracks inside it'); return; }
    if (clip?.torus && clip.torus.events.some(e => e.tick >= clip!.lengthTicks)) {
      const length = clip.lengthTicks;
      clip = { ...clip, torus: { ...clip.torus, events: clip.torus.events.filter(e => e.tick < length) } };
    }
    this.editTrack(track, (t) => ({ ...t, slots: t.slots.map((c, j) => (j === slot ? clip : c)) }), { coalesce });
  }

  get selectedTrack(): Track { return this.project.tracks[this.track]!; }
  get selectedClip(): Clip | null {
    const independent = this.region?.track === this.track ? this.selectedRegion?.clip : undefined;
    return independent ?? this.selectedTrack.slots[this.scene] ?? null;
  }

  setSelectedClip(clip: Clip, coalesce?: string): void {
    const r = this.region?.track === this.track ? this.selectedRegion : null;
    if (!r?.clip) { this.setClip(this.track, this.scene, clip, coalesce); return; }
    if (clip.audio) return;
    if (clip.torus?.events.some(e => e.tick >= clip.lengthTicks)) {
      clip = { ...clip, torus: { ...clip.torus, events: clip.torus.events.filter(e => e.tick < clip.lengthTicks) } };
    }
    this.updateRegion(this.track, r.id, (x) => ({ ...x, clip }), coalesce);
  }

  /** The module at the selected chain position (0 = instrument). */
  get selectedDevice(): DeviceRef | null {
    const c = this.chainView();
    return this.deviceSlot === 0 ? c.instrument : c.effects[this.deviceSlot - 1] ?? null;
  }

  /** The selected chain: the bus selected in MIX, else the selected track. */
  get chain(): number { return this.bus ?? this.track; }

  /** A chain (a track, a return or the master) as the chain views draw it. */
  chainView(i = this.chain): { readonly index: number; readonly name: string; readonly color: string; readonly bus: boolean; readonly instrument: DeviceRef | null; readonly effects: readonly DeviceRef[] } {
    const p = this.project;
    const color = isTrackChain(i) ? p.tracks[i]?.color ?? 'var(--line2)' : isReturn(i) ? returnsOf(p)[i - RETURN_A]?.color ?? 'var(--line2)' : 'var(--orange)';
    return { index: i, name: chainName(p, i), color, bus: isBus(i), instrument: chainInstrument(p, i), effects: chainEffects(p, i) ?? [] };
  }

  /** Select a return or the master chain (MIX strips), or go back to the selected track with null. */
  selectBus(chain: number | null, slot = 1): void {
    this.bus = chain !== null && isBus(chain) ? chain : null;
    this.deviceSlot = this.bus === null ? 0 : slot;
    this.page = 0;
  }

  /** Return A (0) or B (1). */
  returnBus(r: number): Bus { return returnsOf(this.project)[r]!; }

  /** A track's send to return `r`: level (dB, ≤ -70 is off) and pre-fader. One drag is one step. */
  setSend(track: number, r: number, m: { db?: number; pre?: boolean }, coalesce?: string): void {
    this.editTrack(track, (t) => {
      const now = t.sends?.[r] ?? null;
      const db = m.db === undefined ? now?.db ?? -70 : Math.round(Math.min(6, Math.max(-70, m.db)) * 10) / 10;
      const pre = m.pre ?? now?.pre ?? false;
      // Choosing pre or post on a send that is off turns it on at -12 dB, so the choice is heard.
      const level = m.db === undefined && m.pre !== undefined && db <= -70 ? -12 : db;
      const send: Send | null = level <= -70 ? null : { db: level, ...(pre ? { pre: true } : {}) };
      return withSend(t, r, send);
    }, { coalesce });
  }

  /** Volume (dB), pan, mute or solo of return A (0) or B (1). */
  setReturn(r: number, m: { volume?: number; pan?: number; mute?: boolean; solo?: boolean }, coalesce?: string): void {
    const v = m.volume === undefined ? undefined : Math.round(Math.min(6, Math.max(-70, m.volume)) * 10) / 10;
    const pan = m.pan === undefined ? undefined : Math.round(Math.min(1, Math.max(-1, m.pan)) * 100) / 100;
    this.edit((p) => ({
      ...p,
      returns: returnsOf(p).map((b, k) => (k !== r ? b : { ...b, ...(v !== undefined ? { volume: v } : {}), ...(pan !== undefined ? { pan } : {}), ...(m.mute !== undefined ? { mute: m.mute } : {}), ...(m.solo !== undefined ? { solo: m.solo } : {}) })),
    }), { coalesce });
  }

  /** Empty a return's or the master's chain. */
  clearChain(chain: number): void {
    if (!isBus(chain) || !(chainEffects(this.project, chain)?.length)) return;
    this.edit((p) => withChainEffects(p, chain, []), { devices: true });
    if (this.bus === chain) this.deviceSlot = 1;
  }

  info(ref: DeviceRef | null): DeviceInfo | undefined {
    return ref ? this.devices.find((d) => d.instanceId === ref.id) : undefined;
  }

  hello(ref: DeviceRef | null): Hello | null { return this.info(ref)?.hello ?? null; }
  /** A module's latest performance report (protocol 0.6), reactive. */
  reportOf(instanceId: string): ModuleReport | undefined { void this.reportsSeq; return this.studio.reports.get(instanceId); }

  isDrumTrack(i = this.track): boolean {
    const inst = this.project.tracks[i]?.instrument;
    return !!this.hello(inst ?? null)?.voices || inst?.kind === 'drums';
  }

  /** The editor a track opens in when its pane is on AUTO. */
  editorOf(i = this.track): 'roll' | 'steps' | 'tracker' {
    const t = this.project.tracks[i];
    return t?.editor ?? (t?.instrument?.kind === 'torus' || this.isDrumTrack(i) ? 'steps' : 'roll');
  }

  // ---------------------------------------------------------------- layout

  get bottomView(): BottomView {
    // A bus has no clips: its chain (or a module's interface) is what the editor pane shows.
    if (this.bus !== null) return this.layout.bottom.view === 'surface' ? 'surface' : 'chain';
    const t = this.selectedTrack;
    // AUTO opens WAVE on an audio clip (sliced too: STEPS is a pick away).
    if (this.layout.bottom.view === null && this.selectedClip?.audio) return 'wave';
    if (t.editorLocked && t.editor && (this.layout.bottom.view === null || this.layout.bottom.view === 'roll' || this.layout.bottom.view === 'steps')) return t.editor;
    return this.layout.bottom.view ?? this.editorOf();
  }
  get rightView(): RightView {
    if (this.layout.right.view) return this.layout.right.view;
    if (this.bus !== null) return 'params';
    if (this.layout.centre.view === 'timeline' && this.selectedRegion) return 'inspect';
    return this.selectedTrack.instrument ? 'params' : 'inspect';
  }

  setLayout(fn: (l: Layout) => Layout): void {
    this.layout = fn(this.layout);
    this.preset = '';
    const open = (id: PaneId) => id === 'centre' || (id === 'bottom' ? this.layout.bottom.open : id === 'left' ? this.layout.left.open : this.layout.right.open);
    if (!open(this.focus)) this.focus = 'centre';
  }

  usePreset(name: string): void {
    const l = PRESETS[name] ?? this.userPresets[name];
    if (!l) return;
    this.layout = clone(l);
    this.preset = name;
    this.focus = 'centre';
  }

  savePreset(name: string): void {
    const n = name.trim().toUpperCase().slice(0, 16);
    if (!n || n in PRESETS) return;
    this.userPresets = { ...this.userPresets, [n]: clone(this.layout) };
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(this.userPresets));
    this.preset = n;
  }

  deletePreset(name: string): void {
    const { [name]: _, ...rest } = this.userPresets;
    this.userPresets = rest;
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(rest));
  }

  /** Panes that are on screen, in focus order. */
  get panes(): PaneId[] {
    const l = this.layout;
    if (l.bottom.open && l.bottom.max) return ['bottom', ...(l.right.open ? ['right' as const] : [])];
    return [...(l.left.open ? ['left' as const] : []), 'centre', ...(l.bottom.open ? ['bottom' as const] : []), ...(l.right.open ? ['right' as const] : [])];
  }

  cycleFocus(dir: 1 | -1): void {
    const ps = this.panes;
    const i = ps.indexOf(this.focus);
    this.focus = ps[(i + dir + ps.length) % ps.length] ?? 'centre';
  }

  registerSurface(el: HTMLElement, pri: number, id: string | null = null, z = 5): () => void {
    const entry: SurfaceSlotEntry = { el, pri, id, z };
    this.surfaceSlots = [...this.surfaceSlots, entry];
    return () => { this.surfaceSlots = this.surfaceSlots.filter((s) => s !== entry); };
  }
  /** The slot a module's interface is shown in, if any. */
  slotFor(id: string): SurfaceSlotEntry | null {
    const sel = this.selectedDevice?.id ?? null;
    let best: SurfaceSlotEntry | null = null;
    for (const s of this.surfaceSlots) if ((s.id ?? sel) === id && (!best || s.pri > best.pri)) best = s;
    return best;
  }

  /** A module anywhere in the project, with its track. */
  findDevice(id: string): { ref: DeviceRef; track: number } | null {
    const m = findModule(this.project, id);
    return m ? { ref: m.ref, track: m.chain } : null;
  }
  /** Open a module's own window, or bring it to the front. */
  openWindow(id: string): void {
    const sz = this.hello(this.findDevice(id)?.ref ?? null)?.surface;
    if (!sz) return;
    const w = this.windows.find((x) => x.id === id);
    const n = this.windows.length;
    this.windows = [...this.windows.filter((x) => x.id !== id), w ?? firstPlacement(id, sz, n)];
  }
  closeWindow(id: string): void { this.windows = this.windows.filter((x) => x.id !== id); }
  toggleWindow(id: string): void { if (this.windows.some((x) => x.id === id)) this.closeWindow(id); else this.openWindow(id); }
  moveWindow(id: string, patch: Partial<Omit<ModuleWindow, 'id'>>): void {
    this.windows = this.windows.map((x) => (x.id === id ? { ...x, ...patch } : x));
  }
  toggleCardSurface(id: string): void {
    if (this.cardSurface.includes(id) && !this.windows.some((w) => w.id === id)) { this.cardSurface = this.cardSurface.filter((x) => x !== id); return; }
    // One frame per module: showing it in the card brings it back from its window.
    if (!this.cardSurface.includes(id)) this.cardSurface = [...this.cardSurface, id];
    this.closeWindow(id);
  }

  /** Volume (dB), pan, mute or solo of a track: one call, one step. */
  setMix(i: number, m: { volume?: number; pan?: number; mute?: boolean; solo?: boolean }, coalesce?: string): void {
    const v = m.volume === undefined ? undefined : Math.round(Math.min(6, Math.max(-70, m.volume)) * 10) / 10;
    const pan = m.pan === undefined ? undefined : Math.round(Math.min(1, Math.max(-1, m.pan)) * 100) / 100;
    this.editTrack(i, (t) => ({ ...t, ...(v !== undefined ? { volume: v } : {}), ...(pan !== undefined ? { pan } : {}), ...(m.mute !== undefined ? { mute: m.mute } : {}), ...(m.solo !== undefined ? { solo: m.solo } : {}) }), { coalesce });
  }

  /** Select a track, clip slot (scene row), chain module or param page: what the editors and panes follow. */
  select(s: { track?: number; scene?: number; module?: number; page?: number }): void {
    if (s.track !== undefined || s.scene !== undefined) this.region = null;
    if (s.track !== undefined) this.pick(Math.max(0, Math.min(this.project.tracks.length - 1, s.track)), s.scene ?? this.scene);
    else if (s.scene !== undefined) this.scene = Math.max(0, Math.min(SCENES - 1, s.scene));
    if (s.module !== undefined) this.selectModule(Math.max(0, Math.min(2, s.module)));
    if (s.page !== undefined) this.page = Math.max(0, s.page);
  }

  // ---------------------------------------------------------------- clips

  createClip(track = this.track, slot = this.scene, bars = 1): void {
    const letter = 'ABCDEFGHIJKLMNOP'[slot] ?? 'X';
    this.setClip(track, slot, { ...emptyClip(`${letter}${track + 1}`, bars) });
  }

  duplicateClip(track = this.track, slot = this.scene): void {
    const c = this.project.tracks[track]?.slots[slot];
    if (!c) return;
    const slots = this.project.tracks[track]!.slots;
    let to = slots.findIndex((x, j) => j > slot && x === null);
    if (to < 0) to = slots.findIndex((x) => x === null);
    if (to < 0) { this.flash(`${this.project.tracks[track]!.name} has no empty clip slot`); return; }
    this.setClip(track, to, { ...c, id: newId('clip'), name: c.name });
    this.track = track;
    this.scene = to;
  }

  deleteClip(track = this.track, slot = this.scene): void { if (this.project.tracks[track]?.slots[slot]) this.setClip(track, slot, null); }

  copyClip(): void { this.clipboard = this.selectedClip; if (this.clipboard) this.flash(`copied ${this.clipboard.name}`); }
  cutClip(): void { this.copyClip(); if (this.clipboard) { if (this.selectedRegion?.clip) this.deleteRegion(); else this.setClip(this.track, this.scene, null); } }
  pasteClip(): void {
    const c = this.clipboard;
    if (!c) return;
    if (this.selectedRegion?.clip && c.audio) { this.flash('paste audio into a Groove slot'); return; }
    this.setSelectedClip({ ...c, id: newId('clip') });
  }

  setNotes(fn: (notes: readonly Note[]) => Note[], coalesce?: string): void {
    const c = this.selectedClip;
    if (!c) return;
    this.setSelectedClip({ ...c, notes: fn(c.notes) }, coalesce);
  }

  /** Notes of any clip by track/slot (the scene tracker edits several clips). */
  setClipNotes(track: number, slot: number, fn: (notes: readonly Note[]) => Note[], coalesce?: string): void {
    const c = this.project.tracks[track]?.slots[slot];
    if (!c) return;
    this.setClip(track, slot, { ...c, notes: fn(c.notes) }, coalesce);
  }

  setClipBars(bars: number): void {
    const c = this.selectedClip;
    if (!c) return;
    const L = bars * (c.meter ? meterBar(c.meter) : TICKS_PER_BAR);
    this.setSelectedClip({ ...c, lengthTicks: L, notes: c.notes.filter((n) => n.tick < L) });
  }

  renameClip(name: string): void {
    const c = this.selectedClip;
    const n = name.trim().slice(0, 24);
    if (c && n) this.setSelectedClip({ ...c, name: n });
  }
  renameTrack(i: number, name: string): void { const n = name.trim().toUpperCase().slice(0, 12); if (n) this.editTrack(i, (t) => ({ ...t, name: n })); }
  renameScene(r: number, name: string): void {
    const n = name.trim().toUpperCase().slice(0, 12);
    if (n) this.edit((p) => ({ ...p, scenes: p.scenes.map((s, j) => (j === r ? { ...s, name: n } : s)) }));
  }
  setTrackColor(i: number, color: string): void { this.editTrack(i, (t) => ({ ...t, color })); }
  setTrackEditor(i: number, editor: 'roll' | 'steps' | 'tracker' | undefined, locked?: boolean): void {
    this.editTrack(i, (t) => ({ ...t, editor, editorLocked: locked ?? t.editorLocked }));
  }

  transpose(semis: number, only?: readonly Note[]): void {
    this.setNotes((ns) => ns.map((n) => (!only || only.includes(n) ? { ...n, pitch: Math.min(127, Math.max(0, n.pitch + semis)) } : n)), 'transpose');
  }
  quantise(grid = TICKS_PER_STEP, o: Omit<QuantiseOptions, 'grid'> = {}): void {
    const c = this.selectedClip;
    if (c) this.setNotes((ns) => quantiseNotes(ns, c.lengthTicks, { ...o, grid }));
  }
  /** Each note lasts until the next note starts (per pitch-independent order), like a tracker column. */
  legato(): void {
    const c = this.selectedClip;
    if (!c) return;
    const starts = [...new Set(c.notes.map((n) => n.tick))].sort((a, b) => a - b);
    this.setNotes((ns) => ns.map((n) => {
      const next = starts.find((s) => s > n.tick) ?? c.lengthTicks;
      return { ...n, dur: next - n.tick };
    }));
  }

  // ---------------------------------------------------------------- modules

  /** Add a bundled module: an instrument to `track` (the selected one), an effect to `track` or the selected chain (a bus selected in MIX). */
  addDevice(kind: string, track?: number): void {
    const bundled = BUNDLED_DEVICES.find((d) => d.id === kind);
    if (!bundled) return;
    this.placeModule({ id: newId(kind), kind, params: {} }, bundled.role, track);
  }

  private placeModule(ref: DeviceRef, role: 'instrument' | 'effect', track = role === 'effect' ? this.chain : this.track): void {
    if (this.frozenGuard(track)) return;
    if (isBus(track)) {
      // A return or the master takes effects only; a full chain swaps its last effect, as a track's does.
      if (role !== 'effect') { this.flash(`${chainName(this.project, track).toLowerCase()} takes effects only`); return; }
      const fx = chainEffects(this.project, track) ?? [];
      this.edit((p) => withChainEffects(p, track, fx.length >= BUS_FX ? [...fx.slice(0, BUS_FX - 1), ref] : [...fx, ref]), { devices: true });
      this.selectBus(track, Math.min(BUS_FX, fx.length + 1));
      return;
    }
    this.editTrack(track, (t) => {
      if (role === 'instrument') return { ...t, instrument: ref, name: /^\d+$/.test(t.name) ? (BUNDLED_DEVICES.find((d) => d.id === ref.kind)?.title ?? this.loaded.find((m) => m.address === ref.kind)?.title ?? ref.kind).toUpperCase().slice(0, 6) : t.name };
      if (t.effects.length >= TRACK_FX) return { ...t, effects: [...t.effects.slice(0, TRACK_FX - 1), ref] };
      return { ...t, effects: [...t.effects, ref] };
    }, { devices: true });
    this.deviceSlot = role === 'instrument' ? 0 : Math.min(2, this.selectedTrack.effects.length);
    this.page = 0;
  }

  /**
   * LOAD: check a module by address in quarantine, then place it by the kind it declares.
   * An incompatible one never touches a track.
   */
  async loadAddress(address: string): Promise<boolean> {
    const a = address.trim().replace(/^nostr:/, '');
    if (!a) return false;
    this.load = { phase: 'checking', msg: 'checking', sub: 'fetching · verifying · waiting for handshake' };
    const r = await this.studio.probe(a);
    if (!r.ok) {
      const close = r.hello ? `wubl module, ${r.reason}` : 'not a wubl module';
      this.load = { phase: 'fail', msg: say(close), sub: say(r.reason) };
      return false;
    }
    const role = r.hello.role;
    const title = r.hello.name || r.title;
    this.placeModule({ id: newId('mod'), kind: a, params: {} }, role);
    this.load = { phase: 'ok', msg: `${title} · ${role}`, sub: `put on ${this.selectedTrack.name} · ${r.hello.params.length} params${r.hello.surface ? ' · has a surface' : ''}`, role };
    this.remember({ address: a, title, role, color: r.hello.color });
    return true;
  }

  /**
   * LOAD for bytes in hand: a module the agent wrote or a connected one handed over. Same quarantine as an
   * address, and it is also played once; only then are the bytes kept (content addressed) and the module placed.
   */
  async loadBytes(html: string, opts: { title?: string; track?: number; place?: boolean; source?: string; parent?: string; note?: string } = {}): Promise<InstallResult> {
    if (typeof html !== 'string' || !html.trim()) return { ok: false, reason: 'no module bytes', compatible: false };
    if (html.length > 8 * 1024 * 1024) return { ok: false, reason: 'module is larger than 8 MiB', compatible: false };
    const hash = await sha256Hex(html);
    const kind = `${LOCAL_PREFIX}${hash}`;
    const title = opts.title?.trim() || 'module';
    this.load = { phase: 'checking', msg: 'checking', sub: 'starting · waiting for handshake · playing it once' };
    const r = await this.studio.probeSource({ address: kind, html, title, hash }, { exercise: true });
    if (!r.ok) {
      const close = r.hello ? `wubl module, ${r.reason}` : 'not a wubl module';
      this.load = { phase: 'fail', msg: say(close), sub: say(r.reason) };
      return { ok: false, reason: r.reason, compatible: !!r.hello };
    }
    // Kept only once it passed, and before it is placed (mounting reads it from the store).
    await saveLocalModule(kind, { html, title: r.hello.name || title, at: Date.now(), ...(opts.source !== undefined ? { source: opts.source } : {}), ...(opts.parent && opts.parent !== kind ? { parent: opts.parent } : {}), ...(opts.note ? { note: opts.note } : {}) });
    const role = r.hello.role;
    const name = r.hello.name || title;
    const track = opts.track ?? this.track;
    this.remember({ address: kind, title: name, role, color: r.hello.color, local: true }, opts.parent);
    if (opts.place !== false) {
      if (opts.track !== undefined) this.pick(track);
      this.placeModule({ id: newId('mod'), kind, params: {} }, role, track);
    }
    this.load = { phase: 'ok', msg: `${name} · ${role}`, sub: `${opts.place !== false ? `put on ${this.project.tracks[track]?.name ?? track + 1} · ` : ''}${r.hello.params.length} params`, role };
    return { ok: true, kind, title: name, role, track, peak: r.peak, params: r.hello.params.map((p) => ({ id: p.id, name: p.name, min: p.min, max: p.max })) };
  }

  /** Add a module to the LOAD list. */
  private remember(m: LoadedModule, replaces?: string): void {
    if (this.loaded.some((x) => x.address === m.address)) return;
    // A new version goes right after the one it was patched from (older versions stay: tracks may still use them).
    const at = replaces ? this.loaded.findIndex((x) => x.address === replaces) : -1;
    this.loaded = at >= 0 ? [...this.loaded.slice(0, at + 1), m, ...this.loaded.slice(at + 1)] : [...this.loaded, m];
    localStorage.setItem(LOADED_KEY, JSON.stringify(this.loaded));
  }

  /**
   * Put the code of `to` in place of `from`: every instance of `from` (or only `instanceId`) keeps its id, so
   * automation, MIDI maps and sidechains stay; params the new code no longer declares are dropped and the rest
   * clamped to the new ranges. One undoable edit; the studio restarts each instance with the new code.
   */
  swapModule(from: string, to: string, params: readonly ParamSpec[], instanceId?: string): { swapped: number; dropped: string[] } {
    const ids: string[] = [];
    for (const c of allChains(this.project)) for (const d of [c.instrument, ...c.effects]) if (d && d.kind === from && (!instanceId || d.id === instanceId)) ids.push(d.id);
    const dropped = new Set<string>();
    if (!ids.length) return { swapped: 0, dropped: [] };
    this.edit((p) => ids.reduce((q, id) => editModule(q, id, (d) => {
      const kept: Record<string, number> = {};
      for (const [k, v] of Object.entries(d.params)) {
        const spec = params.find((x) => x.id === k);
        if (!spec) { dropped.add(k); continue; }
        kept[k] = Math.max(spec.min, Math.min(spec.max, v));
      }
      return { ...d, kind: to, params: kept };
    }), p), { devices: true });
    return { swapped: ids.length, dropped: [...dropped] };
  }

  /** The bytes of any module kind (bundled, written here or loaded by address), for the workbench. */
  async moduleBytes(kind: string): Promise<{ address: string; html: string; title: string; hash: string } | null> {
    const bundled = BUNDLED_DEVICES.find((d) => d.id === kind);
    if (bundled) return { address: kind, html: bundled.html, title: bundled.title, hash: bundled.hash };
    if (isLocalKind(kind)) {
      const m = await loadLocalModule(kind);
      return m ? { address: kind, html: m.html, title: m.title, hash: kind.slice(LOCAL_PREFIX.length) } : null;
    }
    if (isNappletAddress(kind)) {
      try { const r = await this.studio.resolveAddress(kind); return { address: kind, html: r.html, title: r.title, hash: r.hash }; } catch { return null; }
    }
    return null;
  }

  /** Compatibility with older callers: the role is detected, never chosen. */
  async addAddress(address: string, _role?: 'instrument' | 'effect'): Promise<void> { await this.loadAddress(address); }

  addLoaded(m: LoadedModule): void { this.placeModule({ id: newId('mod'), kind: m.address, params: {} }, m.role); }

  removeDevice(track: number, slot: number): void {
    if (this.frozenGuard(track)) return;
    if (isBus(track)) {
      const fx = chainEffects(this.project, track) ?? [];
      if (slot < 1 || slot > fx.length) return;
      this.edit((p) => withChainEffects(p, track, fx.filter((_, i) => i !== slot - 1)), { devices: true });
      if (this.bus === track) this.deviceSlot = 1;
      return;
    }
    this.editTrack(track, (t) => (slot === 0 ? { ...t, instrument: null } : { ...t, effects: t.effects.filter((_, i) => i !== slot - 1) }), { devices: true });
    this.deviceSlot = 0;
  }

  private editRef(instanceId: string, fn: (d: DeviceRef) => DeviceRef, coalesce?: string): void {
    if (this.frozenModule(instanceId)) return;
    this.edit((p) => editModule(p, instanceId, fn), { coalesce });
  }

  setParam(instanceId: string, id: string, value: number): void {
    if (this.frozenModule(instanceId)) return;
    this.editRef(instanceId, (d) => ({ ...d, params: { ...d.params, [id]: value } }), `param:${instanceId}:${id}`);
    this.studio.scheduler.param(instanceId, id, value);
  }

  toggleBypass(instanceId: string): void { this.editRef(instanceId, (d) => ({ ...d, bypass: !d.bypass })); }

  /**
   * Feed the instrument on `track` a sidechain: another track (by index; its
   * chain output, pre-fader), `LIVE` (the live input), or null for none. A
   * track that would close a loop is refused. Picking the live input arms it,
   * which asks for the microphone, so call this from a click.
   */
  setSidechain(track: number, from: number | typeof LIVE | null): boolean {
    const inst = this.project.tracks[track]?.instrument;
    if (!inst) return false;
    let sidechain: string | undefined;
    if (from === LIVE) sidechain = LIVE;
    else if (typeof from === 'number') {
      if (!sidechainChoices(this.project, track)[from]) { this.status = `track ${from + 1} already listens to track ${track + 1}: that would be a loop`; return false; }
      sidechain = this.project.tracks[from]!.id;
    }
    if (inst.sidechain === sidechain) return true;
    if (from === LIVE && this.live !== 'on' && this.renderBlocks()) return false;
    this.editRef(inst.id, (d) => {
      const { sidechain: _old, ...rest } = d;
      return sidechain === undefined ? rest : { ...rest, sidechain };
    });
    if (from === LIVE && this.live !== 'on') void this.armLive();
    return true;
  }

  /** The sidechain the instrument on `track` actually gets (self, dangling and looping choices resolve to none). */
  sidechainOf(track: number): SidechainSource | null { return resolveSidechains(this.project)[track] ?? null; }

  /** Tracks the instrument on `track` may take a sidechain from. */
  sidechainChoices(track: number): boolean[] { return sidechainChoices(this.project, track); }

  /** Arm the live input (a click: it asks for the microphone). */
  armLive(): Promise<boolean> { return this.renderBlocks() ? Promise.resolve(false) : this.studio.enableLive(); }
  disarmLive(): void { this.studio.disableLive(); }

  paramValue(ref: DeviceRef, spec: ParamSpec): number { return ref.params[spec.id] ?? spec.default; }

  selectModule(slot: number): void {
    if (this.deviceSlot !== slot) { this.deviceSlot = slot; this.page = 0; }
  }

  // ---------------------------------------------------------------- drag & drop, menus

  /** Apply a structural edit (edit.ts), or flash why it can't happen. */
  private restructure(r: Project | string, opts: { panic?: boolean } = {}): boolean {
    if (typeof r === 'string') { this.flash(r); return false; }
    if (r === this.project) return false;
    // Notes in flight belong to the old order; silence them rather than leave them hanging.
    if (opts.panic) this.studio.scheduler.panic();
    this.edit(() => r, { devices: true });
    return true;
  }

  private pick(track: number, scene = this.scene): void {
    if (isBus(track)) { this.selectBus(track); return; }
    if (this.track !== track || this.bus !== null) { this.deviceSlot = 0; this.page = 0; }
    this.track = track;
    this.scene = scene;
  }

  /** Move (or copy) a clip onto a cell. A move swaps with what is there; a copy replaces it. */
  dropClip(from: { track: number; slot: number }, to: { track: number; slot: number }, copy: boolean): void {
    if (this.frozenGuard(to.track) || (!copy && this.frozenGuard(from.track))) return;
    if (this.restructure(dropClip(this.project, from, to, copy))) this.pick(to.track, to.slot);
  }

  dropScene(from: number, at: number, copy: boolean): void {
    const before = new Set(this.project.tracks.flatMap((t) => t.slots.map((c) => c?.id)));
    if (!this.restructure(dropScene(this.project, from, at, copy))) return;
    // Follow the scene: the row holding the new clips (a copy), or the moved one.
    const row = copy
      ? this.project.scenes.findIndex((_, r) => this.project.tracks.some((t) => t.slots[r] && !before.has(t.slots[r]!.id)))
      : Math.min(at, SCENES - 1);
    if (row >= 0) this.scene = row;
  }
  duplicateScene(r: number): void { this.dropScene(r, r + 1, true); }
  insertScene(after: number): void { if (this.restructure(insertScene(this.project, after + 1))) this.scene = Math.min(after + 1, SCENES - 1); }
  deleteScene(r: number): void { this.restructure(deleteScene(this.project, r)); }

  dropTrack(from: number, at: number, copy: boolean): void {
    const id = this.project.tracks[from]?.id;
    if (!this.restructure(dropTrack(this.project, from, at, copy))) return;
    const i = copy ? Math.min(at, this.project.tracks.length - 1) : this.project.tracks.findIndex((t) => t.id === id);
    this.pick(Math.max(0, i));
    this.region = null;
  }
  duplicateTrack(i: number): void {
    // The copy goes right after it: into the next empty track, pushing the ones between along.
    this.dropTrack(i, i + 1, true);
  }
  // ------------------------------------------------------------ tracks, groups, returns, freeze

  /** A new empty track (or group) after the selected one, selected. */
  addTrack(opts: { group?: boolean; at?: number; name?: string } = {}): number | null {
    const at = opts.at ?? Math.min(this.project.tracks.length, this.track + 1);
    if (!this.restructure(addTrack(this.project, at, opts))) return null;
    this.pick(at);
    return at;
  }

  /** Delete a track (or a group, whose tracks go where it went). */
  deleteTrack(i: number): boolean {
    if (!this.restructure(deleteTrack(this.project, i), { panic: true })) return false;
    if (this.track >= this.project.tracks.length) this.pick(this.project.tracks.length - 1);
    else if (this.track > i) this.pick(this.track - 1);
    this.region = null;
    return true;
  }

  /** Put tracks into a new group (placed before the first), selected. */
  groupTracks(indices: readonly number[], name?: string): number | null {
    const ids = indices.map((i) => this.project.tracks[i]?.id);
    const before = new Set(this.project.tracks.map((t) => t.id));
    if (!this.restructure(groupTracks(this.project, indices, name))) return null;
    const g = this.project.tracks.findIndex((t) => !before.has(t.id));
    if (g >= 0) this.pick(g);
    void ids;
    return g;
  }

  /** Dissolve a group: its tracks go where it went. */
  ungroup(g: number): boolean { return this.deleteTrack(g) && true; }

  /** Send a track's strip into a group, or to the master with null. */
  setOutput(i: number, groupId: string | null): boolean { return this.restructure(setOutput(this.project, i, groupId)); }

  /** Groups track `i` may go to. */
  outputChoices(i: number) { return outputChoices(this.project, i); }

  /** A new empty return at the end. */
  addReturn(): number | null {
    if (!this.restructure(addReturn(this.project))) return null;
    return returnsOf(this.project).length - 1;
  }

  /** Remove a return: its effects, sends and automation go. */
  removeReturn(r: number): boolean {
    if (!this.restructure(removeReturn(this.project, r))) return false;
    if (this.bus !== null && isReturn(this.bus) && this.bus - RETURN_A >= returnsOf(this.project).length) this.selectBus(null);
    return true;
  }

  /** The track is frozen: its modules and clips can't change until it is unfrozen. Flashes and answers true when it is. */
  frozenGuard(i: number): boolean {
    const t = this.project.tracks[i];
    if (!t?.frozen) return false;
    this.flash(`${t.name} is frozen: unfreeze it to change it`);
    return true;
  }

  /** The module sits on a frozen track: flashes and answers true. */
  private frozenModule(instanceId: string): boolean {
    const f = this.findDevice(instanceId);
    return !!f && isTrackChain(f.track) && this.frozenGuard(f.track);
  }

  /** Freezing: the track id being rendered, if any. */
  freezing: string | null = $state(null);

  /**
   * Freeze a track: render its chain output (before the fader) along the whole song, store it, and play that
   * instead of its modules, which unload. Only the timeline is frozen: the track's GROOVE clips don't play while
   * it is. Answers why not when it can't.
   */
  /** Why track `i` can't be frozen now, or null when it can. Changes nothing (a dry run checks with this). */
  freezeBlocker(i: number): string | null {
    const t = this.project.tracks[i];
    if (!t) return 'no such track';
    if (t.group) return 'a group has no modules to freeze';
    if (t.frozen) return `${t.name} is already frozen`;
    if (!t.instrument) return `${t.name} has no instrument to freeze`;
    if (!(this.arrangement.lanes[i]?.length)) return `${t.name} has nothing on the timeline to freeze`;
    if (this.liveRender || this.freezing) return RENDER_REASON;
    return null;
  }

  async freeze(i: number, tailSeconds = FREEZE_TAIL_S): Promise<FreezeResult> {
    const t = this.project.tracks[i];
    const no = (reason: string, diagnostic?: FreezeDiagnostic) => { this.flash(reason); return { ok: false as const, reason, ...(diagnostic ? { diagnostic } : {}) }; };
    const blocked = this.freezeBlocker(i);
    if (blocked || !t) return no(blocked ?? 'no such track');
    this.freezing = t.id;
    this.exportProgress = 0;
    let pcm: Float32Array;
    let attempts = 0;
    let only: Set<number> = new Set([i]);
    try {
      // The track's modules must be loaded and running (an unfreeze, an undo or a fresh load mounts them anew):
      // wait for that rather than render without them.
      await this.studio.syncDevices();
      // Only what the track's chain output depends on renders: the track and the tracks it hears as a sidechain,
      // up to the end of its last region (plus the tail). Returns, groups, the master chain and the rest of the
      // song don't play (issue #94: a one-bar track in a six-minute song rendered all of it).
      only = freezeTracks(this.project, i);
      const end = laneEnd(this.project.arrangement, i);
      for (;;) {
        attempts++;
        try {
          const r = await this.studio.renderBuffers({ startTick: 0, endTick: end }, tailSeconds, [{ only: new Set([i]), tap: 'post-fx' }], (x) => { this.exportProgress = x; }, { isolate: only });
          // Frozen audio stands in for the modules: never freeze a chain that rendered without one of them.
          const own = r.skipped.filter((m) => m.track === i);
          if (own.length) return no(`freeze failed: ${own.map((m) => `${m.slot === 0 ? 'the instrument' : `effect ${m.slot}`} (${m.kind}) was ${m.why}${m.error ? `: ${m.error}` : ''}`).join('; ')}. Nothing was frozen: module_health recover, then freeze again`);
          // A remounted module may only have reported its latency during render setup.
          const latency = r.chainLatency?.get(i) ?? 0;
          const body = Math.max(0, r.bodyFrames - latency);
          pcm = trimSilence(r.pcm[0]!.slice(Math.min(latency, (r.pcm[0]!.length >> 1) - 1) * 2), body);
          break;
        } catch (e) {
          // A stall or a module still starting can pass: try once more. A stopped module or a cancel ends it.
          if (e instanceof RenderError && e.diagnostic.retryable && e.diagnostic.error !== 'cancelled' && attempts < FREEZE_ATTEMPTS) continue;
          throw e;
        }
      }
    } catch (e) {
      const message = `freeze failed: ${e instanceof Error ? e.message : String(e)}${attempts > 1 ? ` (tried ${attempts} times)` : ''}. Nothing was frozen: the track is as it was`;
      if (!(e instanceof RenderError)) return no(message);
      return no(message, { ...e.diagnostic, operation: 'freeze', track: i + 1, rendered_tracks: [...only].sort((a, b) => a - b).map((k) => k + 1), attempts, recovery: await this.renderRecovery() });
    } finally {
      this.exportProgress = null;
      this.freezing = null;
    }
    const frames = pcm.length >> 1;
    if (frames > MAX_SAMPLE_FRAMES) return no('the song is too long to freeze (10 minutes at most)');
    const put = await putSample(pcm, `FREEZE ${t.name}`, { derived: { from: t.id } });
    if (!put.ok) return no(put.reason);
    this.studio.holdFrozen(put.id, pcm);
    const k = this.project.tracks.findIndex((x) => x.id === t.id);
    if (k < 0) return no('the track went away while it froze');
    this.edit((p) => ({ ...p, tracks: p.tracks.map((x, j) => (j === k ? { ...x, frozen: { sample: put.id, frames, at: Date.now() } } : x)) }), { devices: true, label: `freeze ${t.name}` });
    return { ok: true, frames, rendered_tracks: [...only].sort((a, b) => a - b).map((k) => k + 1), attempts };
  }

  /** Stop a freeze (or any render) that is running: the track stays as it was. */
  cancelRender(): boolean { return this.studio.cancelRender(); }

  /**
   * After a failed render: the modules that stopped during it restart on their own (the render's cleanup asks
   * for that); wait a moment for them and say whether the live engine is whole again.
   */
  private async renderRecovery(): Promise<FreezeDiagnostic['recovery']> {
    const down = () => this.studio.health().filter((h) => h.state === 'stopped' || h.state === 'loading');
    const was = down().length;
    for (let k = 0; k < 40 && down().length; k++) await new Promise((r) => setTimeout(r, 100));
    const still = down();
    return { attempted: was > 0, live_engine_healthy: still.length === 0, ...(still.length ? { not_running: still.map((h) => `${h.kind} on ${chainLabel(h.track)} (${h.state})`) } : {}), project_restored: true };
  }

  /** Unfreeze: drop the rendered audio and load the track's modules again. */
  unfreeze(i: number): boolean {
    const t = this.project.tracks[i];
    if (!t?.frozen) return false;
    this.edit((p) => ({ ...p, tracks: p.tracks.map((x, j) => { if (j !== i) return x; const { frozen: _f, ...rest } = x; return rest; }) }), { devices: true, label: `unfreeze ${t.name}` });
    return true;
  }

  /**
   * Flatten a frozen track: it becomes an audio track whose timeline plays the frozen audio as one audio clip from
   * song start (the sampler, slot 1, one region from tick 0). Its modules and clips go; name, fader, pan, sends,
   * output, strip tone and width and strip automation stay. One undo step.
   */
  async flatten(i: number): Promise<{ ok: true; track: number; slot: number; sample: string } | { ok: false; reason: string }> {
    const t = this.project.tracks[i];
    const no = (reason: string) => { this.flash(reason); return { ok: false as const, reason }; };
    if (!t) return no('no such track');
    if (!t.frozen) return no(`${t.name} is not frozen: freeze it first`);
    let sample = t.frozen.sample;
    let frames = t.frozen.frames;
    // The frozen audio is at the studio rate; a clip's sample is at the store's rate.
    if (SAMPLE_RATE !== STORE_RATE) {
      const pcm = await getSample(sample);
      if (!pcm) return no('the frozen audio is not on this machine');
      const out = resample(pcm, SAMPLE_RATE, STORE_RATE);
      const put = await putSample(out, `FLAT ${t.name}`, { derived: { from: t.id } });
      if (!put.ok) return no(put.reason);
      sample = put.id;
      frames = out.length >> 1;
    }
    const k = this.project.tracks.findIndex((x) => x.id === t.id);
    if (k < 0 || !this.project.tracks[k]!.frozen) return no('the track changed while it flattened');
    const next = flattenTrack(this.project, k, { sample, frames });
    if (typeof next === 'string') return no(next);
    this.edit(() => next, { devices: true, label: `flatten ${t.name}` });
    return { ok: true, track: k, slot: 0, sample };
  }

  /**
   * A strip's high-pass and low-pass cutoffs (Hz; null or 0 turns one off, a low-pass at 20 kHz is off) and
   * stereo width (0 mono .. 1 unchanged .. 2), for a track, a group (`chain` = its index) or a return
   * (`RETURN_A + r`). Allowed on a frozen track: the strip applies live. One drag is one step.
   */
  setStrip(chain: number, m: StripPatch, coalesce?: string): void {
    const name = chainName(this.project, chain);
    const what = [m.hpf !== undefined ? 'high-pass' : '', m.lpf !== undefined ? 'low-pass' : '', m.width !== undefined ? 'width' : ''].filter(Boolean).join(', ');
    this.edit((p) => withStrip(p, chain, m), { coalesce, label: `${what} · ${name.toLowerCase()}` });
  }

  /**
   * An effect slot's dry/wet blend (`mix` 0 dry .. 1 wet, the default; the shell blends, so any effect can run
   * in parallel) and mid/side mode (`ms`: 'mid' or 'side' processes only that, null is stereo). Not for an
   * instrument. One drag is one step.
   */
  setSlot(instanceId: string, m: SlotPatch, coalesce?: string): boolean {
    const at = findModule(this.project, instanceId);
    if (!at) return false;
    if (at.slot === 0) { this.flash('an instrument has no input to blend'); return false; }
    if (this.frozenModule(instanceId)) return false;
    const what = m.ms !== undefined ? (m.ms ? `${m.ms} only` : 'stereo') : `mix ${Math.round(Math.min(1, Math.max(0, m.mix ?? 1)) * 100)}%`;
    this.edit((p) => withSlotShape(p, instanceId, m), { coalesce, label: `${what} · ${(this.hello(at.ref)?.name ?? at.ref.kind).toLowerCase()}` });
    return true;
  }

  /** A chain's latency in frames (what its live modules declare; a frozen track has none), for the UI. */
  chainLatency(chain: number): number { return this.studio.chainLatency(chain); }

  clearTrack(i: number): void { if (this.frozenGuard(i)) return; if (this.restructure(clearTrack(this.project, i), { panic: true }) && this.track === i) { this.deviceSlot = 0; this.region = null; } }

  dropModule(from: ChainPos, to: ChainPos, copy: boolean): void {
    if (this.frozenGuard(to.track) || (!copy && this.frozenGuard(from.track))) return;
    const src = from.slot === 0 ? chainInstrument(this.project, from.track) : chainEffects(this.project, from.track)?.[from.slot - 1];
    const before = new Set([...this.project.tracks.flatMap((t) => [t.instrument?.id, ...t.effects.map((e) => e.id)]), ...[...returnsOf(this.project).map((_, k) => RETURN_A + k), MASTER_CHAIN].flatMap((c) => (chainEffects(this.project, c) ?? []).map((e) => e.id))]);
    // An instrument changing tracks leaves notes sounding on the old track's state: silence them.
    if (!src || !this.restructure(dropModule(this.project, from, to, copy), { panic: from.slot === 0 && !copy })) return;
    const t = this.chainView(to.track);
    const chain = [t.instrument, ...t.effects];
    const at = chain.findIndex((d) => d && (copy ? !before.has(d.id) : d.id === src.id));
    this.pick(to.track);
    this.selectModule(Math.max(isBus(to.track) ? 1 : 0, at));
  }
  /** A copy of a module right after it (an instrument: onto the first track without one). */
  duplicateModule(track: number, slot: number): void {
    if (slot === 0) {
      const free = this.project.tracks.findIndex((t) => !t.instrument);
      if (free < 0) { this.flash('every track has an instrument'); return; }
      this.dropModule({ track, slot: 0 }, { track: free, slot: 0 }, true);
      return;
    }
    this.dropModule({ track, slot }, { track, slot: slot + 1 }, true);
  }
  /** Add a module from the browser at a chain position. */
  addModuleAt(kind: string, to: ChainPos): void {
    if (this.frozenGuard(to.track)) return;
    const bundled = BUNDLED_DEVICES.find((d) => d.id === kind);
    const loaded = this.loaded.find((m) => m.address === kind);
    const role = bundled?.role ?? loaded?.role;
    if (!role) return;
    const ref = { id: newId(bundled ? kind : 'mod'), kind, params: {} };
    if (!this.restructure(insertModule(this.project, ref, role, to))) return;
    this.pick(to.track);
    this.selectModule(role === 'instrument' ? 0 : (chainEffects(this.project, to.track) ?? []).findIndex((e) => e.id === ref.id) + 1);
  }
  copyParams(ref: DeviceRef): void { this.paramClipboard = { kind: ref.kind, params: { ...ref.params } }; this.flash(`copied ${this.hello(ref)?.name ?? ref.kind} settings`); }
  pasteParams(ref: DeviceRef): void {
    const c = this.paramClipboard;
    if (!c) return;
    if (c.kind !== ref.kind) { this.flash('those settings are for a different module'); return; }
    const hello = this.hello(ref);
    const params: Record<string, number> = {};
    for (const spec of hello?.params ?? []) params[spec.id] = c.params[spec.id] ?? spec.default;
    this.editRef(ref.id, (d) => ({ ...d, params }));
    for (const [k, v] of Object.entries(params)) this.studio.scheduler.param(ref.id, k, v);
  }
  resetParam(ref: DeviceRef, spec: ParamSpec): void { this.setParam(ref.id, spec.id, spec.default); }

  /** Move a region (to a time and maybe another track), or put a copy there. Another track gets the clip too. */
  dropRegion(track: number, id: string, to: { track: number; start: number }, copy: boolean): void {
    if (this.frozenGuard(to.track) || (!copy && this.frozenGuard(track))) return;
    const r = this.arrangement.lanes[track]?.find((x) => x.id === id);
    if (!r) return;
    const start = Math.max(0, to.start);
    if (to.track === track) {
      if (!copy) { this.updateRegion(track, id, (x) => ({ ...x, startTick: start })); return; }
      const c = { ...r, id: newId('rgn'), startTick: start };
      this.editLane(track, (l) => placeRegion(l, c));
      this.selectRegion(track, c.id);
      return;
    }
    const clip = this.project.tracks[track]?.slots[r.slot];
    const dest = this.project.tracks[to.track];
    if (!dest || dest.group) return;
    if (r.clip) {
      const moved = { ...r, id: copy ? newId('rgn') : r.id, startTick: start };
      this.editArrangement((a) => ({ ...a, lanes: a.lanes.map((l, i) => (i === to.track ? placeRegion(l, moved) : i === track && !copy ? l.filter((x) => x.id !== id) : l)) }));
      this.selectRegion(to.track, moved.id);
      return;
    }
    if (!clip) return;
    // The other track plays its own slot: reuse the same slot if it holds this clip (or nothing), else the first empty one.
    let slot = dest.slots[r.slot] === null || dest.slots[r.slot]?.id === clip.id ? r.slot : dest.slots.findIndex((c) => c === null);
    if (slot < 0) { this.flash(`${dest.name} has no empty clip slot`); return; }
    const moved = { ...r, id: copy ? newId('rgn') : r.id, slot, startTick: start };
    this.edit((p) => {
      const a = p.arrangement ?? emptyArrangement();
      const tracks = dest.slots[slot] ? p.tracks : p.tracks.map((t, i) => (i === to.track ? { ...t, slots: t.slots.map((c, j) => (j === slot ? { ...clip, id: newId('clip') } : c)) } : t));
      const lanes = a.lanes.map((l, i) => (i === to.track ? placeRegion(l, moved) : i === track && !copy ? l.filter((x) => x.id !== id) : l));
      return { ...p, tracks, arrangement: { ...a, lanes } };
    });
    this.selectRegion(to.track, moved.id);
  }

  /** Cut the selected region at the playhead (or the cue when stopped). */
  splitRegion(track = this.region?.track, id = this.region?.id, at = this.songTick ?? this.cue): void {
    if (track !== undefined && this.frozenGuard(track)) return;
    if (track === undefined || !id) return;
    const r = this.arrangement.lanes[track]?.find((x) => x.id === id);
    if (!r) return;
    const lane = splitRegion(this.arrangement.lanes[track] ?? [], id, at, this.regionClip(track, r)?.lengthTicks ?? TICKS_PER_BAR);
    if (!lane) { this.flash('move the playhead inside the region to split it'); return; }
    this.editLane(track, () => lane);
  }

  /** Give a region its own copy. A sample clip stays in the sampler's Groove slots. */
  makeRegionUnique(track: number, id: string): void {
    if (this.frozenGuard(track)) return;
    const r = this.arrangement.lanes[track]?.find((x) => x.id === id);
    const clip = r && this.project.tracks[track]?.slots[r.slot];
    if (!r || !clip || r.clip) return;
    if (!clip.audio) {
      this.updateRegion(track, id, (x) => ({ ...x, clip: { ...clip, id: newId('clip') } }));
      this.selectRegion(track, id);
      return;
    }
    const slot = this.project.tracks[track]!.slots.findIndex((c) => c === null);
    if (slot < 0) { this.flash(`${this.project.tracks[track]!.name} has no empty clip slot`); return; }
    this.edit((p) => {
      const a = p.arrangement ?? emptyArrangement();
      return {
        ...p,
        tracks: p.tracks.map((t, i) => (i === track ? { ...t, slots: t.slots.map((c, j) => (j === slot ? { ...clip, id: newId('clip'), name: `${clip.name} 2`.slice(0, 24) } : c)) } : t)),
        arrangement: { ...a, lanes: a.lanes.map((l, i) => (i === track ? l.map((x) => (x.id === id ? { ...x, slot } : x)) : l)) },
      };
    });
    this.selectRegion(track, id);
  }

  /** Set a clip's length (any clip, not only the selected one). */
  setClipBarsAt(track: number, slot: number, bars: number): void {
    const c = this.project.tracks[track]?.slots[slot];
    if (!c) return;
    const L = bars * (c.meter ? meterBar(c.meter) : TICKS_PER_BAR);
    this.setClip(track, slot, { ...c, lengthTicks: L, notes: c.notes.filter((n) => n.tick < L) });
  }

  /** Open the bottom editor on what is selected. */
  openEditor(): void {
    this.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true } }));
    this.focus = 'bottom';
  }

  // ---------------------------------------------------------------- transport

  togglePlay(): void {
    if (this.renderBlocks()) return;
    void this.studio.resume();
    const s = this.studio.scheduler;
    if (s.playing && this.take) void this.stopTake(true);
    if (s.playing) { this.recHeld.clear(); s.stop(); }
    else { this.audioOffNote(); s.play(this.cue); }
  }

  /** The modules are busy rendering (an export, a bounce, a freeze), so nothing plays until it ends: say so. Editing goes on. */
  renderBlocks(): boolean {
    if (!this.liveRender) return false;
    this.flash(RENDER_REASON);
    return true;
  }

  /** With the audio engine off a launch waits for a beat that never comes: say so (a launch still queues, and
   *  starts once RETRY brings the engine back). */
  private audioOffNote(): void {
    if (this.audioError) this.flash(`Audio is off (${this.audioError}): press RETRY`);
    else if (this.audioRestarting) this.flash('Audio is restarting: this starts as soon as it is back');
  }

  launch(track: number, slot: number): void {
    if (this.renderBlocks()) return;
    void this.studio.resume();
    this.audioOffNote();
    const t = this.project.tracks[track];
    const view = this.tracks[track];
    // A take on this track ends on the next launch quantum, whatever is launched (its own cell too).
    const take = this.take;
    if (take?.track === track) { void this.stopTake(); if (!t?.slots[slot] || take.slot === slot) return; }
    // ● on and the track armed: launching an empty cell records a take into it.
    else if (this.rec && this.armed === track && t && !t.slots[slot] && !this.take) { void this.recordTake(track, slot); return; }
    if (!t?.slots[slot]) { this.studio.scheduler.launch(track, null); return; }
    if (view && view.slot === slot && this.playing) this.studio.scheduler.launch(track, null);
    else this.studio.scheduler.launch(track, slot);
  }

  stopTrack(track: number): void { if (this.renderBlocks()) return; if (this.take?.track === track) void this.stopTake(); this.studio.scheduler.launch(track, null); }
  stopAll(): void { if (this.renderBlocks()) return; if (this.take) void this.stopTake(); for (let i = 0; i < this.project.tracks.length; i++) this.studio.scheduler.launch(i, null); }

  launchScene(row: number): void { if (this.renderBlocks()) return; void this.studio.resume(); this.audioOffNote(); this.studio.scheduler.launchScene(row); }

  // ---------------------------------------------------------------- audio clips, samples, takes, bounce

  /** Decode an audio file, store it (content addressed) and put it in a slot (default: the selection). */
  importSample(file: File | { bytes: ArrayBuffer; name: string }, target?: { track: number; slot: number }): Promise<PlaceResult> { return this.audioWork.importSample(file, target); }
  importSampleBytes(bytes: ArrayBuffer, name: string, target?: { track: number; slot: number }): Promise<PlaceResult> { return this.audioWork.importSample({ bytes, name }, target); }
  /** A stored sample as an audio clip at (track, slot); adds or swaps in the sampler by the rules, or says why not. */
  placeSample(sampleId: string, track = this.track, slot = this.scene): Promise<PlaceResult> { return this.audioWork.placeSample(sampleId, track, slot); }
  /** Delete a stored sample; refused while a clip uses it. */
  deleteSample(sampleId: string): Promise<{ ok: true } | Fail> { return this.audioWork.deleteSample(sampleId); }
  /** Change an audio clip's region, gain, reverse, source tempo or warp. One undo step (or one per `coalesce` burst). */
  setAudio(track: number, slot: number, patch: AudioPatch, coalesce?: string): { ok: true } | Fail { return this.audioWork.setAudio(track, slot, patch, coalesce); }
  /** Slice → STEPS: slices at transients, on a grid per bar ('1/4' '1/8' '1/16'), or n equal ones (a number); 'off' unslices. */
  sliceClip(track: number, slot: number, mode: SliceMode, snap = false): Promise<SliceResult> { return this.audioWork.sliceClip(track, slot, mode, snap); }
  /** Warp an audio clip to the song tempo and render its stretch; resolves when the clip plays it. */
  stretchClip(track: number, slot: number): Promise<StretchResult> { return this.audioWork.stretchClip(track, slot); }
  normaliseClip(track: number, slot: number): Promise<{ ok: true; gain: number } | Fail> { return this.audioWork.normaliseClip(track, slot); }
  /** WAVE/INSPECT: off (not warped), ready, rendering, waiting (render pending), or the reason it failed. */
  stretchStatus(clip: Clip | null): 'off' | 'ready' | 'rendering' | 'waiting' | string {
    const a = clip?.audio;
    if (!clip || !a?.warp) return 'off';
    const st = this.stretching[clip.id];
    if (st) return st;
    return stretchReady(a, this.project.bpm, this.audioWork.have) ? 'ready' : 'waiting';
  }
  /** Arm (or disarm) a track for recording takes. Arming asks for the microphone, so call it from a click. */
  toggleArm(track = this.track): void {
    if (this.armed === track) {
      this.armed = null;
      // At once: the input is about to go.
      if (this.take?.track === track) void this.stopTake(true);
      // Keep the input on while a sidechain listens to it.
      if (!this.project.tracks.some((t) => t.instrument?.sidechain === LIVE)) this.disarmLive();
      return;
    }
    if (this.renderBlocks()) return;
    this.armed = Math.max(0, Math.min(this.project.tracks.length - 1, track));
    void this.armLive();
  }
  /** Record the live input into an empty slot (from the next launch quantum). See AudioWork.recordTake. */
  recordTake(track?: number, slot?: number, o?: TakeOptions): Promise<{ ok: true; track: number; slot: number } | Fail> { return this.audioWork.recordTake(track, slot, o); }
  /** End the take at the next launch quantum (`now`: at once); resolves with the new clip. */
  stopTake(now = false): Promise<PlaceResult> { return this.audioWork.stopTake(now); }
  /** Throw the recording take away (nothing is stored). */
  cancelTake(): boolean { return this.audioWork.cancelTake(); }
  /** Where a take would land, decided before recording (see AudioWork.takeTarget). */
  takeTarget(track?: number, slot?: number) { return this.audioWork.takeTarget(track, slot); }
  /** Peaks of the take recording now, one per input chunk. */
  takePeaks(): readonly number[] { return this.audioWork.takePeaks(); }
  /** Remove a recorded take's clip (its sample stays in SAMPLES). */
  discardTake(clipId: string): { ok: true } | Fail {
    if (this.reviewTake === clipId) this.reviewTake = null;
    return this.audioWork.discardTake(clipId);
  }

  /**
   * Open the RECORD view (FILE › Record…, 5, a cell's Record a take here), aimed at (track, slot) when given.
   * Opening it turns the input on (which asks for the microphone); nothing records until REC.
   */
  openRecord(target?: { track: number; slot: number }): void {
    if (target) this.recordSetup = { ...this.recordSetup, track: target.track, slot: target.slot };
    if (this.layout.centre.view !== 'record') this.setLayout((l) => ({ ...l, centre: { view: 'record' }, bottom: { ...l.bottom, max: false } }));
    this.focus = 'centre';
    if (!this.liveRender && (this.live === 'off' || this.live === 'denied')) void this.armLive();
  }

  /** Leaving RECORD: let the microphone go unless a track is armed, a take records or a sidechain listens. */
  leftRecord(): void {
    if (this.armed !== null || this.take || this.project.tracks.some((t) => t.instrument?.sidechain === LIVE)) return;
    if (this.live === 'on' || this.live === 'pending') this.disarmLive();
  }

  /** REC in the RECORD view: record with its choices (or stop the take, or at once when stopping already). */
  async recordFromView(): Promise<void> {
    if (this.take) { if (this.take.phase === 'waiting') this.cancelTake(); else void this.stopTake(this.take.phase === 'finishing'); return; }
    const o = this.recordSetup;
    const r = await this.recordTake(o.track ?? undefined, o.slot ?? undefined, { start: o.start, countIn: o.start === 'song' ? o.countIn : 0, bars: o.bars, launch: false });
    if (!r.ok) return;
    this.reviewTake = null;
    const done = await this.audioWork.takeDone;
    if (done?.ok) { this.reviewTake = done.clip; this.recordSetup = { ...this.recordSetup, track: null, slot: null }; }
  }
  /** Bounce a clip, a scene row or the timeline loop to a new audio clip. */
  bounce(o: BounceOptions): Promise<BounceResult> { return this.audioWork.bounce(o); }
  /** An edited copy of a sample (trim, snap, fades, normalise, pitch shift keeping the length, reverse). */
  editSample(id: string, ops: EditOps, opts?: { name?: string; into?: { track: number; slot: number } }): Promise<EditResult> { return this.audioWork.editSample(id, ops, opts); }
  /** Move an audio clip's region off silence and/or onto zero crossings. */
  tidyClip(track: number, slot: number, opts: { silence?: boolean; snap?: boolean }): Promise<{ ok: true; start: number; frames: number } | Fail> { return this.audioWork.tidyClip(track, slot, opts); }
  /** Tags, licence, attribution, source, category; or a new name. */
  describeSample(id: string, about: SampleTags | null, name?: string): Promise<{ ok: true; info: SampleInfo } | Fail> { return this.audioWork.describeSample(id, about, name); }
  /** A track instrument's keymap (multisampling); null clears it. */
  setKeymap(track: number, keymap: Keymap | null, opts?: { replace?: boolean; label?: string }): MapResult { return this.audioWork.setKeymap(track, keymap, opts); }
  /** Build a keymap from samples by pitch, as a kit, or one sample over every key. */
  mapSamples(track: number, ids: readonly string[], mode: MapMode, opts?: Parameters<AudioWork['mapSamples']>[3]): Promise<MapResult> { return this.audioWork.mapSamples(track, ids, mode, opts); }

  setBpm(bpm: number): void {
    const b = Math.round(Math.min(300, Math.max(20, bpm)) * 100) / 100;
    if (b === this.project.bpm) return;
    this.edit((p) => ({ ...p, bpm: b }), { coalesce: 'bpm' });
    this.studio.scheduler.setBpm(b);
  }

  /** Tap tempo: the average of the last taps within two seconds of each other. */
  tap(): void {
    const now = performance.now();
    this.taps = [...this.taps.filter((t) => now - t < 2000), now].slice(-5);
    if (this.taps.length < 2) return;
    const span = (this.taps[this.taps.length - 1]! - this.taps[0]!) / (this.taps.length - 1);
    this.setBpm(Math.round((60000 / span) * 10) / 10);
  }

  setSwing(v: number): void {
    const s = Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
    this.edit((p) => (p.swing === s ? p : { ...p, swing: s }), { coalesce: 'swing' });
  }
  setLaunchQuantum(ticks: number): void { this.edit((p) => (p.launchQuantum === ticks ? p : { ...p, launchQuantum: ticks })); }
  setMaster(db: number): void {
    const v = Math.round(Math.min(6, Math.max(-70, db)) * 10) / 10;
    this.edit((p) => ({ ...p, masterVolume: v }), { coalesce: 'master' });
  }
  setOctave(o: number): void { this.octave = Math.min(8, Math.max(0, Math.round(o))); }
  setVelocity(v: number): void { this.velocity = Math.min(1, Math.max(0.05, Math.round(v * 100) / 100)); }
  setMetronome(on: boolean): void { this.metronome = on; this.studio.metronome = on; }

  /** MIDI can arm and launch within one browser frame. Apply the arm before the launch. */
  setRecording(on: boolean): void {
    if (this.renderBlocks()) return;
    this.rec = on;
    this.studio.scheduler.setRecording(on);
  }

  noteOn(note: number, vel = this.velocity, frame = this.audibleFrame(), auditionSlot?: number): void {
    if (this.renderBlocks()) return;
    void this.studio.resume();
    this.studio.scheduler.live(this.track, { kind: 'on', note, vel }, auditionSlot);
    if (this.rec && this.studio.scheduler.playing) {
      // A launch or follow action can change the audible clip before key-up.
      // Capture the attack's local clock and destination together.
      const tick = this.studio.scheduler.tickAtFrame(frame);
      const { slot, startTick } = this.studio.scheduler.trackAt(this.track, frame);
      if (tick === null) return;
      const clip = slot !== null ? this.selectedTrack.slots[slot] : null;
      if (slot === null || !clip) { this.flash('launch a clip to record into'); return; }
      this.recHeld.set(`${this.selectedTrack.id}:${note}`, { slot, clip: clip.id, startTick: tick, local: tick - startTick, vel });
    }
  }

  /** A pad may be released after selecting or moving another track. */
  noteOff(note: number, f = this.audibleFrame(), track = this.track, grid = TICKS_PER_STEP): void {
    const target = this.project.tracks[track];
    if (!target) return;
    this.studio.scheduler.live(track, { kind: 'off', note });
    const key = `${target.id}:${note}`;
    const h = this.recHeld.get(key);
    if (!h) return;
    this.recHeld.delete(key);
    const end = this.studio.scheduler.tickAtFrame(f);
    const clip = target.slots[h.slot];
    if (end === null || end < h.startTick || clip?.id !== h.clip) return;
    const rec = recordNote(clip, { startTick: h.local, endTick: h.local + Math.max(1, end - h.startTick), pitch: note, vel: h.vel }, grid);
    this.setClip(track, h.slot, rec, 'record');
  }

  setHorizonLock(ms: number | null): void { this.studio.horizonLock = ms; this.horizon = ms ?? this.studio.horizonMs; }

  flash(text: string): void {
    const msg = say(text);
    this.status = msg;
    setTimeout(() => { if (this.status === msg) this.status = ''; }, 2500);
  }

  /**
   * Export. `song`: the timeline when it has regions, else the scene sequence;
   * `timeline` / `scenes` force one; `scene`: the selected scene, looped.
   */
  async exportScenes(mode: 'song' | 'scene' | 'timeline' | 'scenes', signal?: AbortSignal): Promise<Blob | null> {
    return exportScenes(this, mode, signal);
  }
}

export { BLOCK, SAMPLE_RATE };
