import { AcousticIdentity, MechanicalNoise, StableVariation, eventSeed, qualityDetail, qualityTier, type DeviceDefinition, type DeviceProcessor, type RenderContext } from '@wubl/device';
import { Drummer, type DrummerSettings, type Hit, type Stroke } from './drummer.ts';
import { clamp01 } from './dsp.ts';
import { BEATER, IMPLEMENT, KITS, type DrumSpec, type Implement, type Kit } from './kits.ts';
import { Drum, type DrumConfig } from './membrane.ts';
import { Cymbal, HiHat } from './metal.ts';
import { Mics, Src } from './mics.ts';
import { Brush, Claps, Particles, Wood } from './objects.ts';
import { ARTICULATIONS, BASE, DEFAULTS, IMPLEMENTS, V, VOICES, noteFx, pages, params } from './params.ts';
import { PRESETS } from './presets.ts';

/**
 * SKIN: acoustic percussion and the drummer (LI-001 chapter 11).
 *
 * A kit of resonating objects (modal membranes with shells, air and wires; cymbals and a continuous
 * hi-hat; particles, brushes, claps and wood), coupled to each other, heard through close mics,
 * overheads and a room, and played by a drummer who turns written notes into strokes: which limb, how
 * high the stick comes from, where it lands and exactly when (§11.11–11.13). Voices map from note 36
 * (§11.16); the first eight are the `drums` device's, so patterns move across unchanged.
 */

interface Queued { frame: number; off: boolean; voice: number; stroke: Stroke | null }

const MAX_PENDING = 64;

export function createSkin(sampleRate: number) {
  const sr = sampleRate;
  const p: Record<string, number> = { ...DEFAULTS };
  let kit: Kit = KITS[p.model!]!;
  let identity = new AcousticIdentity(p.identity!, `skin:${kit.name}`);
  const id = () => identity;

  // ---- the objects ----
  const kick = new Drum(sr, id, 'kick');
  const snare = new Drum(sr, id, 'snare');
  const toms = [new Drum(sr, id, 'tom-floor'), new Drum(sr, id, 'tom-mid'), new Drum(sr, id, 'tom-high')];
  const conga = new Drum(sr, id, 'conga');
  const frame = new Drum(sr, id, 'frame');
  const tamb = new Drum(sr, id, 'tamb');
  const jingles = new Particles(sr, id, 'jingles');
  const hat = new HiHat(sr, 72, id);
  const ride = new Cymbal(sr, 96, id, 'ride');
  const crash = new Cymbal(sr, 96, id, 'crash');
  const sus = new Cymbal(sr, 96, id, 'sus');
  const wood = new Wood(sr, id);
  const shaker = new Particles(sr, id, 'shaker');
  const claps = new Claps(sr, id);
  const brush = new Brush(sr);
  const pedal = new MechanicalNoise(sr, 2);
  const mics = new Mics(sr);
  const drummer = new Drummer(sr, id);
  const sv = new StableVariation(identity, sr, 1.5);

  // Every object, for waking and clearing. `awake` is rechecked every 64 samples (absolute count).
  const objects = [kick, snare, toms[0]!, toms[1]!, toms[2]!, conga, frame, tamb, jingles, hat, ride, crash, sus, wood, shaker, claps, brush, pedal];
  const awake = new Uint8Array(objects.length);
  const O = { kick: 0, snare: 1, t0: 2, t1: 3, t2: 4, conga: 5, frame: 6, tamb: 7, jingles: 8, hat: 9, ride: 10, crash: 11, sus: 12, wood: 13, shaker: 14, claps: 15, brush: 16, pedal: 17 };
  /**
   * Each object's loudest output over the current 64 samples. A struck object that has decayed below
   * about −115 dBFS with nothing touching it is cleared to exact zero and sleeps: inaudible, and it
   * spares the CPU the seconds a lightly damped mode takes to reach the resonators' own floor.
   */
  const peak = new Float64Array(objects.length);
  const SLEEP_LEVEL = 2e-6;
  const calm = (k: number): boolean => { const o = objects[k] as { calm?: boolean }; return o.calm === true; };
  /** Samples since each object woke, counted per object so the decision never depends on the clock. */
  const since = new Int32Array(objects.length);
  /** Wake object k (a sleeping one starts counting its quiet windows afresh). */
  function rouse(k: number): void { if (!awake[k]) { since[k] = 0; peak[k] = 0; } awake[k] = 1; }
  /** After object k made `y` this sample: every 64 of its samples, let it sleep if it is inaudible. */
  function track(k: number, y: number): void {
    const a = Math.abs(y); if (a > peak[k]!) peak[k] = a;
    if (++since[k]! >= 64) {
      since[k] = 0;
      if (peak[k]! < SLEEP_LEVEL && calm(k)) { objects[k]!.clear(); awake[k] = 0; }
      peak[k] = 0;
    }
  }
  let anyAwake = false;
  let idleRun = 0;
  let tick = 0;

  // ---- configuration ----
  let implement: Implement = kit.implement;
  /** Output trims per source, measured so each voice at full velocity peaks near the same level. */
  const trims = { kick: 0.25, snare: 0.185, brush: 1.6, tom: 0.145, hat: 0.85, ride: 3.4, crash: 6, sus: 30, perc: 1 };
  let dirtyKit = true; let dirtyMix = true;

  const drumCfg = (d: DrumSpec, o: { tune?: number; depth?: number; metal?: number; ring?: number; damp?: number; size?: number }, modes: number, extra: Partial<DrumConfig> = {}): DrumConfig => {
    const warmth = p.warmth! / 100; const age = p.age! / 100;
    const size = Math.pow(2, ((p.kit_size! / 100) * 0.35) + (o.size ?? 0));
    return {
      inch: d.inch * size,
      f01: d.f01 * Math.pow(2, o.tune ?? 0) / Math.pow(size, 0.9) * (1 - 0.04 * age),
      depth: d.depth * Math.pow(2, o.depth ?? 0),
      metal: clamp01(d.metal + (o.metal ?? 0)),
      t60: d.t60 * (o.ring ?? 1) * (1 + 0.25 * age) * (1.1 - 0.2 * warmth),
      damp: clamp01(d.damp + (o.damp ?? 0) + (p.kit_damp! / 100) * 0.45),
      reso: d.reso, air: d.air,
      body: clamp01(p.body! / 100) * (0.6 + 0.4 * age),
      dull: clamp01(0.15 + 0.45 * warmth + 0.35 * age),
      modes,
      ...extra,
    };
  };

  function configureKit(): void {
    kit = KITS[Math.round(clamp01(p.model! / Math.max(1, KITS.length - 1)) * (KITS.length - 1))]!;
    identity = new AcousticIdentity(Math.round(p.identity!), `skin:${kit.name}`);
    implement = p.sticks! >= 1 ? (IMPLEMENTS[Math.round(p.sticks!)] as Implement) : kit.implement;
    const tier = qualityTier(p.quality!);
    const dm = qualityDetail(tier, { sketch: 7, play: 10, render: 24 });
    const cm = qualityDetail(tier, { sketch: 20, play: 40, render: 96 });
    const hm = qualityDetail(tier, { sketch: 16, play: 32, render: 72 });
    const warmth = p.warmth! / 100; const age = p.age! / 100;
    kick.configure(drumCfg(kit.kick, { tune: (p.kick_tune! / 100) * 0.6, depth: p.kick_depth! / 100, damp: (p.kick_damp! / 100) * 0.6 }, dm));
    snare.configure(drumCfg(kit.snare, { tune: (p.sn_tune! / 100) * 0.7, metal: p.sn_shell! / 100 }, dm, { wires: clamp01((p.sn_wires! / 65) * kit.snare.wires), rim: 1 }));
    const ring = 0.35 + 1.3 * (p.tom_ring! / 100);
    kit.toms.forEach((t, i) => toms[i]!.configure(drumCfg(t, { tune: (p.tom_tune! / 100) * 0.6, depth: p.tom_depth! / 100, metal: p.tom_shell! / 100, ring }, dm)));
    conga.configure(drumCfg(kit.conga, { size: -(p.kit_size! / 100) * 0.35 }, Math.min(dm, 12)));
    frame.configure(drumCfg(kit.frame, { size: -(p.kit_size! / 100) * 0.35 }, Math.min(dm, 12)));
    tamb.configure(drumCfg(kit.tamb, { size: -(p.kit_size! / 100) * 0.35 }, 6));
    jingles.configure({ grains: 0.6, size: 0.5, shell: 1, jingle: true });
    const csize = Math.pow(2, (p.cym_size! / 100) * 0.25);
    const bright = (b: number) => clamp01(b + p.cym_mat! / 200 - 0.35 * (warmth - 0.5) - 0.3 * age);
    const decay = p.cym_decay! / 100;
    ride.configure({ inch: kit.ride.inch * csize, bright: bright(kit.ride.bright), t60: kit.ride.t60 * (1 - 0.25 * age), bell: kit.ride.bell, trash: clamp01(kit.ride.trash + 0.4 * age), modes: cm }, decay);
    crash.configure({ inch: kit.crash.inch * csize, bright: bright(kit.crash.bright), t60: kit.crash.t60 * (1 - 0.25 * age), bell: kit.crash.bell, trash: clamp01(kit.crash.trash + 0.4 * age), modes: cm }, decay);
    sus.configure({ inch: 18 * csize, bright: bright(0.7), t60: 6, bell: 0.25, trash: 0, modes: Math.round(cm * 0.7) }, decay);
    hat.configure({ inch: kit.hat.inch * Math.pow(2, (p.hat_size! / 100) * 0.2), weight: Math.max(-1, Math.min(1, kit.hat.weight + p.hat_weight! / 100)), bright: bright(kit.hat.bright), modes: hm, pressure: p.hat_press! / 100 });
    wood.configure(kit.wood.hz * (1 - 0.1 * warmth), kit.wood.t60 * (1 + 0.3 * age), kit.wood.hollow);
    shaker.configure({ grains: p.sh_grains! / 100, size: kit.shaker.size, shell: clamp01(kit.shaker.shell + (p.sh_shell! - 40) / 100) });
    claps.configure(kit.claps);
    brush.configure(p.br_spread! / 100, p.br_surf! / 100);
    mics.room.configure(kit.room.size * (0.7 + 0.6 * (p.distance! / 100)), kit.room.t60, clamp01(kit.room.dark + 0.3 * (warmth - 0.5)));
    // Couple the drums (§11.14): the kick and toms move the air the toms' and snare's heads feel.
    hatBase();
    dirtyKit = false;
    dirtyMix = true;
  }

  function configureMix(): void {
    const m = kit.mics;
    mics.configure({
      close: clamp01((p.mic_close! / 70) * m.close), oh: clamp01((p.mic_oh! / 70) * m.oh), room: clamp01((p.mic_room! / 45) * m.room), bleed: p.mic_bleed! / 100,
      distance: p.distance! / 100, position: p.position! / 100, width: p.width! / 100, air: p.air! / 100, colour: m.colour,
      gain: 0.55 * Math.pow(10, p.volume! / 20),
    });
    if (!anyAwake) mics.settle();
    dirtyMix = false;
  }

  // ---- the hi-hat foot ----
  /** Whether the foot is at the OPEN baseline (after a CH or a pedal), so OPEN moves it. */
  let hatAtBase = true;
  function hatBase(): void {
    if (!hatAtBase) return;
    // A silent hat is simply set where the foot rests; a sounding one glides there.
    if (!awake[O.hat]) hat.place((p.open! / 100) * 0.8); else hat.foot((p.open! / 100) * 0.8, 0.15);
  }

  // ---- events ----
  const fx = new Map<number, Record<string, number>>();
  const pending: Hit[] = [];
  const queue: Queued[] = [];
  const lastDelay = new Int32Array(VOICES.length);
  let now = 0;
  const settings = (): DrummerSettings => ({
    performer: p.performer!, auto: p.auto!, pocket: p.pocket!, swing: p.swing!, energy: p.energy!, movement: p.movement!, life: p.life!, touch: p.touch!,
    dominant: p.dominant!, rebound: p.rebound!, grip: p.grip!, accent: p.accent!,
  });
  function enqueue(q: Queued): void {
    let i = queue.length;
    while (i > 0 && queue[i - 1]!.frame > q.frame) i--;
    queue.splice(i, 0, q);
  }

  function wake(i: number): void { rouse(i); anyAwake = true; idleRun = 0; }

  /** Play one stroke on its object. */
  function fire(st: Stroke): void {
    const imp = IMPLEMENT[implement];
    const grip = p.grip! / 100;
    const warmth = p.warmth! / 100;
    const e = clamp01(st.energy);
    const hard = clamp01(imp.hardness * st.hardness * (0.8 + 0.4 * grip) * (1.15 - 0.3 * warmth));
    const contact = imp.contactMs * (1.25 - 0.5 * grip);
    const a = st.art;
    const r = st.r;
    switch (st.voice) {
      case V.KICK: {
        const b = BEATER[p.kick_beater! >= 1 ? Math.round(p.kick_beater!) : kit.beater]!;
        const bury = a === 'BURIED' ? 1 : p.rebound! < 35 ? 1 - p.rebound! / 35 : 0;
        kick.strike({ energy: e, hardness: clamp01(b.hardness * st.hardness * (1.15 - 0.3 * warmth)), contactMs: b.contactMs, r: r >= 0 ? r : 0.12, area: b.area, bury });
        pedal.trigger({ level: 0.004 * e, hz: 2400, q: 2, decay: 0.03, click: b.click }, st.seed);
        wake(O.kick); wake(O.pedal);
        break;
      }
      case V.SNARE: case V.BRUSH: {
        snare.reseedWires(st.seed);
        if (st.voice === V.BRUSH || (implement === 'BRUSHES' && a !== 'RIMSHOT' && a !== 'XSTICK')) {
          brush.tap(e, st.seed); wake(O.brush);
        } else {
          const rr = r >= 0 ? r : a === 'CENTRE' ? 0.04 : a === 'OFFCTR' ? 0.45 : a === 'EDGE' ? 0.9 : a === 'RIMSHOT' ? 0.25 : (p.sn_pos! / 100) * 0.85;
          snare.strike({ energy: e, hardness: hard, contactMs: contact, r: rr, area: imp.area, rim: a === 'RIMSHOT' ? 1 : a === 'EDGE' ? 0.15 : 0, mute: a === 'MUTE' ? 0.85 : 0 });
          if (a === 'BUZZ') for (let k = 1; k <= 4; k++) enqueue({ frame: now + Math.round(k * (0.012 + 0.003 * k) * sr), off: false, voice: V.SNARE, stroke: { ...st, energy: e * Math.pow(0.55, k), art: 'AUTO', rebound: true } });
        }
        wake(O.snare);
        break;
      }
      case V.RIM:
        snare.reseedWires(st.seed);
        snare.strike({ energy: e, hardness: 0.95, contactMs: 0.4, r: 0.8, area: 0.02, rim: 1, head: 0.12, mute: 0.55 });
        wake(O.snare);
        break;
      case V.TOM: case V.MTOM: case V.HTOM: {
        const t = st.voice === V.TOM ? 0 : st.voice === V.MTOM ? 1 : 2;
        const rr = r >= 0 ? r : a === 'EDGE' ? 0.85 : a === 'CENTRE' ? 0.05 : 0.32;
        if (implement === 'BRUSHES') toms[t]!.strike({ energy: e * 0.8, hardness: 0.3, contactMs: 3, r: rr, area: 0.15, mute: a === 'MUTE' ? 0.85 : 0 });
        else toms[t]!.strike({ energy: e, hardness: hard, contactMs: contact, r: rr, area: imp.area, rim: a === 'RIMSHOT' ? 0.6 : 0, mute: a === 'MUTE' ? 0.85 : 0 });
        wake(O.t0 + t);
        break;
      }
      case V.CH: case V.OH: {
        const open = st.voice === V.OH;
        if (open) { hatAtBase = false; hat.foot(Math.max((p.open! / 100) * 0.8, 0.72), 0.7); }
        else { hatAtBase = true; hat.foot((p.open! / 100) * 0.8, 0.95); }
        const region = r >= 0 ? r : a === 'BELL' ? 0.05 : open || a === 'ACCENT' || a === 'EDGE' ? 0.92 : 0.38;
        // A pair of plates under the stick: the clash compresses the range a single head would have.
        hat.strike(Math.pow(e, 0.75) * (implement === 'BRUSHES' ? 0.6 : 1), implement === 'BRUSHES' ? 0.3 : hard, region, st.seed);
        wake(O.hat);
        break;
      }
      case V.PH:
        hatAtBase = true;
        if (a === 'SPLASH') hat.splash(e); else hat.stamp(e);
        wake(O.hat);
        break;
      case V.RIDE: case V.CRASH: {
        const cym = st.voice === V.RIDE ? ride : crash;
        if (a === 'CHOKE') { cym.choke(e, st.seed); wake(st.voice === V.RIDE ? O.ride : O.crash); break; }
        const region = r >= 0 ? r : a === 'BELL' ? 0.04 : a === 'BOW' ? 0.5 : a === 'EDGE' ? 0.95 : st.voice === V.RIDE ? (p.cym_edge! / 100) * (a === 'ACCENT' ? 1.15 : 1) : 0.93;
        cym.strike({ energy: e * (implement === 'BRUSHES' ? 0.55 : 1), hardness: implement === 'MALLETS' ? 0.06 : implement === 'BRUSHES' ? 0.3 : implement === 'HANDS' ? 0.15 : hard, region, seed: st.seed });
        wake(st.voice === V.RIDE ? O.ride : O.crash);
        break;
      }
      case V.SWELL:
        if (a === 'CHOKE') sus.choke(e, st.seed); else sus.swell(e, 1.5 + 3 * (1 - e) * (p.cym_decay! / 100), st.seed);
        wake(O.sus);
        break;
      case V.CLAP: claps.clap(e, st.seed); wake(O.claps); break;
      case V.PERC: {
        // Conga by hand: an open tone at the edge, a slap (accent), a bass tone at the centre, a muted tone.
        const slap = a === 'ACCENT' || a === 'RIMSHOT';
        const rr = r >= 0 ? r : a === 'CENTRE' ? 0.05 : slap ? 0.82 : 0.78;
        conga.strike({ energy: e, hardness: slap ? 0.55 : 0.12, contactMs: slap ? 1.2 : 3.5, r: rr, area: slap ? 0.06 : 0.2, mute: a === 'MUTE' ? 0.8 : slap ? 0.25 : 0 });
        wake(O.conga);
        break;
      }
      case V.FRAME: {
        const rr = r >= 0 ? r : a === 'EDGE' || a === 'ACCENT' ? 0.88 : 0.12;
        frame.strike({ energy: e, hardness: rr > 0.6 ? 0.4 : 0.08, contactMs: rr > 0.6 ? 1.5 : 5, r: rr, area: rr > 0.6 ? 0.05 : 0.3, mute: a === 'MUTE' ? 0.8 : 0 });
        wake(O.frame);
        break;
      }
      case V.WOOD: wood.strike(e, implement === 'MALLETS' ? 0.3 : implement === 'HANDS' ? 0.2 : 0.9, r >= 0 ? r : 0.25); wake(O.wood); break;
      case V.TAMB:
        tamb.strike({ energy: e * 0.6, hardness: 0.2, contactMs: 3, r: 0.5, area: 0.2 });
        jingles.hit(e, st.seed); jingles.move(e * 0.5, 0.06, 1, st.seed);
        wake(O.tamb); wake(O.jingles);
        break;
      case V.SHAKER: {
        const sixteenth = 60 / Math.max(20, lastBpm) / 4;
        shaker.move(e * (0.4 + 1.2 * p.sh_force! / 100), sixteenth * (0.5 + 1.2 * p.sh_motion! / 100), shakerDir.get(st.seed) ?? 1, st.seed);
        shakerDir.delete(st.seed);
        wake(O.shaker);
        break;
      }
      case V.SWEEP: {
        const bar = (60 / Math.max(20, lastBpm)) * 4;
        brush.sweep(e * (0.3 + 1.2 * p.br_press! / 100), bar / (0.5 + 1.5 * p.br_speed! / 100), 1, st.path, st.seed);
        wake(O.brush); wake(O.snare);
        break;
      }
    }
  }
  /** Shaker strokes' directions by seed: forward on the grid's even sixteenths, back on the odd. */
  const shakerDir = new Map<number, number>();
  let lastBpm = 120;

  function resolvePending(ctx: RenderContext): void {
    if (pending.length === 0) return;
    lastBpm = ctx.bpm;
    const strokes = drummer.resolve(pending, settings(), ctx.bpm, ctx.playing);
    for (let i = 0; i < strokes.length; i++) {
      const st = strokes[i]!; const h = pending[i]!;
      if (st.dropped) continue;
      // The shaker's direction follows its place on the grid (forward on the beat, back off it).
      if (st.voice === V.SHAKER) { const g = Math.round(h.phraseMs / (60000 / Math.max(20, ctx.bpm) / 4)); shakerDir.set(st.seed, g % 2 ? -1 : 1); }
      const f = h.frame + st.delay;
      lastDelay[st.voice] = st.delay;
      if (st.art === 'FLAM' || st.art === 'DRAG') {
        // Graces from the other hand at the written time; the main stroke after them.
        const n = st.art === 'FLAM' ? 1 : 2;
        for (let k = 0; k < n; k++) enqueue({ frame: f + Math.round(k * 0.022 * sr), off: false, voice: st.voice, stroke: { ...st, energy: st.energy * 0.35, hardness: st.hardness * 0.7, art: 'AUTO', r: 0.55 } });
        enqueue({ frame: f + Math.round((n === 1 ? 0.025 : 0.06) * sr), off: false, voice: st.voice, stroke: { ...st, art: 'AUTO' } });
      } else enqueue({ frame: f, off: false, voice: st.voice, stroke: st });
    }
    pending.length = 0;
  }

  function clearAll(): void {
    for (const o of objects) o.clear();
    mics.clear(); awake.fill(0); anyAwake = false;
    queue.length = 0; pending.length = 0; fx.clear(); shakerDir.clear();
  }

  // ---- mixing helpers ----
  const pos = () => p.position! / 100;

  const proc: DeviceProcessor & { readonly reports: Drummer['player']['report']; readonly drummer: Drummer } = {
    reports: drummer.player.report,
    drummer,
    at(f: number): void { sv.at(f); now = f; },
    param(pid: string, v: number): void {
      if (!(pid in p) || !Number.isFinite(v)) return;
      p[pid] = v;
      if (pid === 'open') { hatBase(); return; }
      if (pid.startsWith('mic_') || pid === 'distance' || pid === 'position' || pid === 'width' || pid === 'air' || pid === 'volume') { dirtyMix = true; if (pid === 'distance') dirtyKit = true; return; }
      if (['performer', 'auto', 'pocket', 'swing', 'energy', 'movement', 'life', 'touch', 'dominant', 'rebound', 'grip', 'accent', 'kick_beater', 'sn_pos', 'cym_edge', 'br_press', 'br_speed', 'sh_force', 'sh_motion'].includes(pid)) return;
      dirtyKit = true;
    },
    noteFx(note: number, fid: string, v: number): void {
      let m = fx.get(note); if (!m) { m = {}; fx.set(note, m); }
      m[fid] = v;
    },
    noteOn(note: number, vel: number): void {
      const voice = note - BASE;
      const f = fx.get(note); fx.delete(note);
      if (voice < 0 || voice >= VOICES.length || !(vel > 0) || pending.length >= MAX_PENDING) return;
      const phraseMs = sv.position();
      const explicit = f?.var;
      const seed = eventSeed(identity, note, phraseMs, explicit);
      pending.push({ frame: now, voice, vel: Math.min(1, vel), art: Math.max(0, Math.min(ARTICULATIONS.length - 1, Math.round(f?.art ?? 0))), pos: Math.max(0, Math.min(100, f?.pos ?? 0)), hand: Math.round(f?.hnd ?? 0), path: Math.round(f?.pth ?? 0), seed, phraseMs });
    },
    noteOff(note: number): void {
      const voice = note - BASE;
      if (voice === V.SWEEP || voice === V.SWELL) enqueue({ frame: now + lastDelay[voice]!, off: true, voice, stroke: null });
    },
    panic(): void { clearAll(); sv.reset(); drummer.reset(); },
    /**
     * Everything that defines the kit is a parameter. The device state only marks a reload: restoring
     * starts a new phrase (the drummer has just sat down), so a reopened project plays as it did from
     * its start.
     */
    getState(): unknown { return { skin: 1 }; },
    setState(): void { sv.reset(); drummer.reset(); },
    render(out: Float32Array, offset: number, frames: number, ctx: RenderContext): void {
      if (dirtyKit) configureKit();
      if (dirtyMix) configureMix();
      resolvePending(ctx);
      const close = mics.close; const full = mics.full;
      const position = pos();
      const coup = p.coupling! / 100;
      for (let i = 0; i < frames; i++) {
        const fr = ctx.frame + i;
        while (queue.length && queue[0]!.frame <= fr) {
          const q = queue.shift()!;
          now = q.frame;
          if (q.off) { if (q.voice === V.SWEEP) brush.lift(); else if (q.voice === V.SWELL) sus.release(); }
          else fire(q.stroke!);
        }
        const o = offset + i;
        if (!anyAwake) { out[o * 2] = 0; out[o * 2 + 1] = 0; continue; }
        // Kick.
        let kickHead = 0;
        if (awake[O.kick]) {
          const y = kick.process(0, 0) * trims.kick;
          kickHead = kick.head;
          close[Src.Kick] = (kick.head * (1.1 - 0.5 * position) + (kick.resoOut + kick.shellOut) * (0.4 + 0.8 * position)) * trims.kick;
          full[Src.Kick] = y;
          track(O.kick, Math.abs(y));
        }
        const pressure = awake[O.kick] ? kick.resoMotion * 0.4 + kickHead * 0.002 : 0;
        // Snare, with the brush and the wires.
        if (awake[O.brush]) brush.process();
        // The kick's air reaches the snare's bottom head and buzzes its wires even when it is not played.
        if (awake[O.snare] || awake[O.brush] || coup * Math.abs(pressure) > 1e-6) {
          if (!awake[O.snare]) rouse(O.snare);
          const y = snare.process(awake[O.brush] ? brush.drive * 2.5 : 0, coup * pressure * 0.5);
          const w = snare.wiresProcess(coup * pressure * 0.3);
          const bd = awake[O.brush] ? brush.direct * trims.brush : 0;
          const top = snare.head + snare.rimOut + bd;
          close[Src.SnareTop] = (top * (1.05 - 0.4 * position) + (snare.shellOut + snare.resoOut) * (0.3 + 0.8 * position)) * trims.snare;
          close[Src.SnareBottom] = (2.5 * w + 0.3 * snare.resoOut) * trims.snare;
          full[Src.SnareTop] = (y + bd) * trims.snare;
          full[Src.SnareBottom] = w * trims.snare * 1.8;
          track(O.snare, Math.abs(y * trims.snare) + Math.abs(w * trims.snare));
        }
        // Toms, pushed by the kick's air and by the larger toms (floor → mid → high: a chain with no
        // loop, so the coupling cannot feed back on itself; each drum's head-to-head air is bounded inside).
        let below = 0;
        for (let t = 0; t < 3; t++) {
          const ti = O.t0 + t;
          const tom = toms[t]!;
          // The kick's air reaches the floor tom; the smaller toms answer the floor tom and the kick only
          // once something there is loud enough to move them (a sleeping tom is not woken for less).
          const air = coup * (pressure * (t === 0 ? 0.4 : 0.15) + 0.0004 * below);
          if (awake[ti]) below += tom.head;
          if (!awake[ti] && (t === 0 ? air === 0 : Math.abs(air) < 2e-4)) continue;
          if (!awake[ti]) rouse(ti);
          const y = tom.process(0, air) * trims.tom;
          track(ti, Math.abs(y));
          close[Src.FloorTom + t] = (tom.head * (1.05 - 0.4 * position) + (tom.shellOut + tom.resoOut) * (0.3 + 0.8 * position)) * trims.tom;
          full[Src.FloorTom + t] = y;
        }
        if (awake[O.hat]) { const y = hat.process() * trims.hat; close[Src.Hat] = y; full[Src.Hat] = y; track(O.hat, Math.abs(y)); }
        if (awake[O.ride]) { const y = ride.process() * trims.ride; full[Src.Ride] = y; track(O.ride, Math.abs(y)); }
        let cy = 0;
        if (awake[O.crash]) { const y = crash.process() * trims.crash; cy += y; track(O.crash, Math.abs(y)); }
        if (awake[O.sus]) { const y = sus.process() * trims.sus; cy += y; track(O.sus, Math.abs(y)); }
        if (cy !== 0) full[Src.Crash] = cy;
        let pc = 0;
        if (awake[O.conga]) { const y = conga.process(0, 0) * 1.2; pc += y; track(O.conga, Math.abs(y)); }
        if (awake[O.frame]) { const y = frame.process(0, 0) * 0.6; pc += y; track(O.frame, Math.abs(y)); }
        if (awake[O.tamb]) { const y = tamb.process(0, 0) * 0.07; pc += y; track(O.tamb, Math.abs(y)); }
        if (awake[O.jingles]) pc += jingles.process() * 0.04;
        if (awake[O.wood]) pc += wood.process() * 0.4;
        if (awake[O.shaker]) pc += shaker.process() * 0.025;
        if (awake[O.claps]) pc += claps.process() * 2;
        if (awake[O.pedal]) { const m = pedal.next(); close[Src.Kick] = close[Src.Kick]! + m; full[Src.Kick] = full[Src.Kick]! + m; }
        if (pc !== 0) { close[Src.Perc] = pc; full[Src.Perc] = pc; }
        mics.process();
        let L = mics.out[0]!; let R = mics.out[1]!;
        // A safety limiter: transparent below 0.9, never above 1.
        L = L > 0.9 ? 0.9 + 0.1 * Math.tanh((L - 0.9) * 10) : L < -0.9 ? -0.9 - 0.1 * Math.tanh((-L - 0.9) * 10) : L;
        R = R > 0.9 ? 0.9 + 0.1 * Math.tanh((R - 0.9) * 10) : R < -0.9 ? -0.9 - 0.1 * Math.tanh((-R - 0.9) * 10) : R;
        out[o * 2] = Number.isFinite(L) ? L : 0; out[o * 2 + 1] = Number.isFinite(R) ? R : 0;
        // Every 64 samples (absolute), let sleeping objects sleep; once all are quiet and the room has
        // died away, clear the microphones and output exact zero.
        if (++tick >= 64) {
          tick = 0;
          let any = false;
          for (let k = 0; k < objects.length; k++) {
            if (awake[k] && !objects[k]!.active) awake[k] = 0;
            if (awake[k]) any = true;
          }
          if (!any) {
            idleRun += 64;
            if (!mics.active && idleRun > 0.05 * sr) { mics.clear(); anyAwake = false; }
          } else idleRun = 0;
        }
      }
    },
  };
  return proc;
}

export const definition: DeviceDefinition = {
  name: 'skin',
  role: 'instrument',
  color: '#C9A27A',
  params,
  pages,
  noteFx,
  voices: VOICES,
  // The factory kits, so PARAMS › PRESET, BROWSER and agents list what the surface shows.
  presets: PRESETS,
  // Protocol 0.5 (LI-001 §13.1): a kit played by one drummer (two hands, two feet) and a second player
  // for the hand percussion. FREE and ASSIST let a pattern exceed the limbs (reported); HUMAN never does.
  performance: {
    range: { lowest: BASE, highest: BASE + VOICES.length - 1, comfortable: [BASE, BASE + 11] },
    articulations: ARTICULATIONS,
    articulationFx: 'art',
    expression: ['touch', 'energy', 'pocket', 'open', 'pos'],
    polyphony: { physical: 4, unconstrained: true },
    model: 'model',
    identity: 'identity',
    performer: { modes: ['FREE', 'ASSIST', 'HUMAN'], param: 'performer', constraints: ['two hands', 'two feet', 'stroke speed', 'reach'] },
  },
  reports: true,
  surface: { w: 720, h: 300 },
  create({ sampleRate }) { return createSkin(sampleRate); },
};
