/**
 * get_levels: the agent's ears. Listens for a stretch and reports, per chain, how loud each module's output was,
 * the chain's level before and after its fader, the master, and in words where the sound stops.
 */
import { isTrackChain, chainEffects, chainInstrument, chainName, isReturn, MASTER_CHAIN, RETURN_A, returnsOf, MAX_TRACKS, type DeviceRef, type Project } from '@wubl/engine';
import { diagnose, toDb, type ChainLevels, type LevelWindow, type StageLevel } from '../audio/levels.ts';
import type { DeviceInfo } from '../audio/studio.ts';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import type { Store } from '../state.svelte.ts';
import { intIn, numIn, obj, opt, ToolError, track0, type AgentTool } from './args.ts';

const RUNNING = new Set(['streaming', 'starved']);

function titleOf(store: Store, ref: DeviceRef): string {
  return store.hello(ref)?.name ?? store.studio.helloOfKind(ref.kind)?.name ?? BUNDLED_DEVICES.find((d) => d.id === ref.kind)?.title
    ?? store.loaded.find((m) => m.address === ref.kind)?.title ?? ref.kind;
}

function stage(store: Store, infos: readonly DeviceInfo[], w: LevelWindow, chain: number, slot: number, ref: DeviceRef): StageLevel {
  const info = infos.find((d) => d.instanceId === ref.id);
  const status = info?.status ?? 'loading';
  return {
    chain: slot, title: info?.hello?.name ?? titleOf(store, ref), db: toDb(w.stages.get(`${chain}:${slot}`) ?? 0),
    ...(ref.bypass ? { bypassed: true } : {}), running: RUNNING.has(status), ...(RUNNING.has(status) ? {} : { status }),
  };
}

function chainLevels(store: Store, p: Project, infos: readonly DeviceInfo[], w: LevelWindow, chain: number): ChainLevels {
  const inst = chainInstrument(p, chain);
  const stages = [
    ...(inst ? [stage(store, infos, w, chain, 0, inst)] : []),
    ...(chainEffects(p, chain) ?? []).map((e, j) => stage(store, infos, w, chain, j + 1, e)),
  ];
  let fader: ChainLevels['fader'];
  if (isTrackChain(chain)) {
    const t = p.tracks[chain]!;
    fader = { mute: t.mute, soloedElsewhere: !t.solo && p.tracks.some((x) => x.solo), volume_db: t.volume };
  } else if (isReturn(chain)) {
    const rs = returnsOf(p);
    const b = rs[chain - RETURN_A]!;
    fader = { mute: b.mute, soloedElsewhere: !b.solo && rs.some((x) => x.solo), volume_db: b.volume };
  }
  return {
    ...(isTrackChain(chain) ? { notes: w.notes.get(chain) ?? 0 } : { input_db: toDb(w.inputs.get(chain) ?? 0) }),
    stages,
    pre_fader_db: toDb(w.outputs.get(chain) ?? 0),
    post_fader_db: toDb(w.strips[chain] ?? 0),
    ...(fader ? { fader } : {}),
  };
}

function report(c: ChainLevels, isTrack: boolean) {
  const { fader, ...rest } = c;
  void fader;
  const problem = diagnose(c, isTrack);
  return {
    ...rest,
    stages: c.stages.map((s) => ({ chain: s.chain, title: s.title, peak_db: s.db, ...(s.bypassed ? { bypassed: true } : {}), ...(s.running ? {} : { status: s.status }) })),
    ...(problem ? { problem } : {}),
  };
}

export const LEVEL_TOOLS: readonly AgentTool[] = [
  {
    name: 'get_levels',
    description: 'Listen for `seconds` (default 2) and report how loud everything actually was: for each track, the notes that reached its instrument, the peak (dBFS, null = silence) out of each module in its chain (chain 0 = instrument, then each effect), the level before and after its fader, and a `problem` sentence saying where the sound stops (for example a filter that lets nothing through, a muted track, an instrument that got notes but made no sound). Also the returns, the master chain and the master output. Use it after building or changing a track, and whenever something is silent, too quiet or clipping. Something must be playing: start the transport with a clip launched, or pass `audition` (a pitch) with `track` to hold that note on the track while listening.',
    inputSchema: obj({
      seconds: { type: 'number', minimum: 0.25, maximum: 10 },
      track: { type: 'integer', minimum: 1, maximum: MAX_TRACKS },
      audition: { type: 'integer', minimum: 0, maximum: 127 },
      velocity: { type: 'number', minimum: 0.05, maximum: 1 },
    }),
    readOnly: true,
    async run(store, a) {
      const seconds = opt(a.seconds, (v) => numIn(v, 0.25, 10, 'seconds')) ?? 2;
      const only = a.track !== undefined ? track0(a.track) : null;
      const pitch = opt(a.audition, (v) => intIn(v, 0, 127, 'audition'));
      if (pitch !== undefined && only === null) throw new ToolError('audition needs a track to play the note on');
      const vel = opt(a.velocity, (v) => numIn(v, 0.05, 1, 'velocity')) ?? store.velocity;
      const studio = store.studio;
      if (studio.exporting) throw new ToolError('a render is running: nothing plays until it ends');
      const ms = seconds * 1000;
      const tap = studio.openLevels();
      try {
        if (pitch !== undefined && only !== null) {
          void studio.resume();
          studio.scheduler.live(only, { kind: 'on', note: pitch, vel });
          // Release before the end, so the window also hears the note's tail.
          await new Promise((r) => setTimeout(r, ms * 0.75));
          studio.scheduler.live(only, { kind: 'off', note: pitch });
          await new Promise((r) => setTimeout(r, ms * 0.25));
        } else {
          await new Promise((r) => setTimeout(r, ms));
        }
        // Let the strip meters catch up with what the chains rendered ahead.
        tap.window.chainsDone = true;
        await new Promise((r) => setTimeout(r, studio.horizonMs + studio.audio.latency * 1000 + 60));
      } finally {
        tap.close();
      }
      const w = tap.window;
      const p = store.project;
      const infos = studio.deviceInfos();
      const tracks = p.tracks.map((t, i) => ({ i, t })).filter(({ i, t }) => (only === null ? !!t.instrument : i === only));
      const out = {
        seconds,
        playing: store.playing,
        ...(pitch !== undefined ? { audition: { track: only! + 1, pitch } } : {}),
        tracks: tracks.map(({ i, t }) => ({ track: i + 1, name: t.name, ...report(chainLevels(store, p, infos, w, i), true) })),
        returns: returnsOf(p).map((b, r) => ({ track: b.name, name: chainName(p, RETURN_A + r), ...report(chainLevels(store, p, infos, w, RETURN_A + r), false) })),
        master: {
          volume_db: p.masterVolume ?? 0,
          ...((p.masterEffects ?? []).length ? report(chainLevels(store, p, infos, w, MASTER_CHAIN), false) : {}),
          out_db: { left: toDb(w.master[0]), right: toDb(w.master[1]) },
        },
      };
      const heard = out.tracks.some((t) => t.pre_fader_db !== null) || w.master[0] > 0 || w.master[1] > 0;
      const notes = [...w.notes.values()].reduce((x, y) => x + y, 0);
      let note: string | undefined;
      if (w.ticks === 0) note = 'the audio engine is not running: a person has to click or press a key in the studio once to start audio';
      else if (!heard && notes === 0 && !store.playing) note = 'nothing played while listening: start the transport with a clip launched, or pass audition and track';
      else if (out.tracks.some((t) => t.post_fader_db !== null) && out.master.out_db.left === null && out.master.out_db.right === null) {
        note = `the tracks reach the mix but the master output is silent: check the master volume (${p.masterVolume ?? 0} dB) and the master chain's effects`;
      }
      return note ? { ...out, note } : out;
    },
  },
];
