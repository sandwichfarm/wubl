/**
 * Small instruments built only from the acoustic library, one per family of primitives. They are the
 * library's proof: each passes `checkDevice` and every check of the verification kit, and `string` is
 * the reference instrument the render budget is measured on. They are test fixtures, not products.
 */
import type { DeviceDefinition, DeviceProcessor } from '../../src/core.ts';
import { midiToHz } from '../../src/dsp.ts';
import {
  AcousticIdentity, BodyResonator, BreathPerformer, CouplingMatrix, Ensemble, Exciter, Friction, IDENTITY_PARAM, MechanicalNoise,
  MicPair, ModalBank, OrganicModulator, PERFORMER_PARAM, PlayerModel, QUALITY_PARAM, RECORDING_PARAMS, Radiator, StableVariation,
  VARIATION_FX, Variation, Waveguide, performerMode, qualityDetail, qualityTier, type QualityTier,
} from '../../src/acoustic/index.ts';

const shared = [IDENTITY_PARAM, QUALITY_PARAM, ...RECORDING_PARAMS];
const pages = (extra: string[]) => [{ name: 'MAIN', params: extra.slice(0, 4) }, { name: 'RECORDING', params: ['distance', 'position', 'width', 'air'] }, { name: 'ADVANCED', params: ['identity', 'quality'] }];

/** The plumbing every fixture shares: identity, stable variation, explicit seeds, the mic pair. */
class Common {
  identity: AcousticIdentity;
  variation: StableVariation;
  readonly v = new Variation();
  readonly fx = new Float64Array(128);
  tier: QualityTier = 'PLAY';
  readonly mic: MicPair;
  readonly o = new Float64Array(2);
  readonly p: Record<string, number> = {};
  constructor(readonly sr: number, readonly model: string, sources: number, size: number) {
    this.identity = new AcousticIdentity(42, model);
    this.variation = new StableVariation(this.identity, sr);
    this.mic = new MicPair(sr, sources, { size });
  }
  param(id: string, v: number): boolean {
    this.p[id] = v;
    if (id === 'identity') { this.identity = new AcousticIdentity(v, this.model); this.variation = new StableVariation(this.identity, this.sr); return true; }
    if (id === 'quality') { this.tier = qualityTier(v); return true; }
    if (id === 'distance' || id === 'position' || id === 'width' || id === 'air') { this.mic.setPerspective({ [id]: v / 100 }); return true; }
    return false;
  }
  /** The seed of a note-on now (and forget its explicit seed). */
  seed(note: number): number { const s = this.variation.onset(note, this.fx[note] || undefined); this.fx[note] = 0; this.v.set(s); return s; }
  write(out: Float32Array, j: number, gain: number): void { this.mic.process(this.o); out[j] = this.o[0]! * gain; out[j + 1] = this.o[1]! * gain; }
}

const BAR = [1, 2.756, 5.404, 8.933, 13.34, 18.64, 24.81, 31.87, 39.81, 48.63, 58.33, 68.91, 80.37, 92.71, 105.9, 120.0];

/** A struck bar: `ModalBank` + `Exciter.strike` + stable variation of the strike point. */
export const struck: DeviceDefinition = {
  name: 'struck', role: 'instrument',
  params: [{ id: 'hardness', name: 'HARD', min: 0, max: 1, default: 0.6 }, ...shared],
  pages: pages(['hardness']), noteFx: [VARIATION_FX],
  create({ sampleRate: sr }) {
    const c = new Common(sr, 'struck', 1, 0.6);
    c.mic.setSource(0, { x: 0.3 });
    const voices = Array.from({ length: 8 }, () => ({ note: -1, bank: new ModalBank(sr, 16), exc: new Exciter(sr, 10), age: 0 }));
    let hardness = 0.6; let age = 0;
    const proc: DeviceProcessor = {
      at: (f) => c.variation.at(f),
      noteFx(n, id, v) { if (id === 'var') c.fx[n] = v; },
      noteOn(n, vel) {
        c.seed(n);
        const v = voices.find((x) => x.note === n) ?? voices.reduce((a, b) => (a.bank.energy() < b.bank.energy() ? a : b));
        if (v.note !== n) v.bank.clear();
        v.note = n; v.age = ++age;
        const f0 = midiToHz(n);
        for (let k = 0; k < 16; k++) v.bank.setMode(k, f0 * BAR[k]! * (1 + c.identity.spread('mode', n * 16 + k, 0.004)), 2.5 / (1 + 0.7 * k), 1 / Math.sqrt(k + 1));
        const pos = 0.18 + 0.12 * c.v.unit('strike-pos');
        for (let k = 0; k < 16; k++) v.bank.setDrive(k, Math.sin(Math.PI * (k + 1) * pos));
        v.bank.active = qualityDetail(c.tier, { sketch: 6, play: 12, render: 16 });
        v.exc.strike(vel, { hardness: hardness * (0.95 + 0.1 * c.v.unit('hardness')) });
      },
      noteOff() {},
      panic() { for (const v of voices) { v.bank.clear(); v.exc.clear(); v.note = -1; } c.mic.clear(); c.variation.reset(); },
      param(id, v) { if (!c.param(id, v) && id === 'hardness') hardness = v; },
      render(out, off, frames) {
        for (let i = 0; i < frames; i++) {
          let y = 0;
          for (const v of voices) if (v.bank.ringing || v.exc.active) y += v.bank.process(v.exc.next());
          c.mic.input(0, y);
          c.write(out, (off + i) * 2, 0.25);
        }
      },
      getState: () => ({ identity: c.identity.seed }),
    };
    return proc;
  },
};

/**
 * The reference instrument: hammered stiff strings (`Waveguide` with `Dispersion`, struck at a contact
 * point by `Exciter.hammer`), coupled at the bridge (`CouplingMatrix`), a `BodyResonator`, dampers and
 * key noise (`MechanicalNoise`), heard through a `MicPair`.
 */
export const string: DeviceDefinition = {
  name: 'string', role: 'instrument',
  params: [{ id: 'hardness', name: 'HARD', min: 0, max: 1, default: 0.5 }, { id: 'body', name: 'BODY', min: 0, max: 1, default: 0.5 }, ...shared],
  pages: pages(['hardness', 'body']), noteFx: [VARIATION_FX],
  create({ sampleRate: sr }) {
    const c = new Common(sr, 'string', 3, 1.4);
    c.mic.setSource(0, { x: 0.15 }); c.mic.setSource(1, { x: 0.6, spread: 0.8 }); c.mic.setSource(2, { x: 0.1, mechanical: true });
    const N = 8;
    const voices = Array.from({ length: N }, () => ({ note: -1, wg: new Waveguide(sr, 25, 8), exc: new Exciter(sr, 12), held: false }));
    const body = new BodyResonator(sr, 8, 30);
    const mech = new MechanicalNoise(sr, 6);
    const bridge = new CouplingMatrix(N, { bound: 0.5 });
    const outs = new Float64Array(N); const feed = new Float64Array(N);
    let hardness = 0.5; let bodyAmt = 0.5;
    const configureBody = () => body.configure({ identity: c.identity, modes: [{ hz: 110, t60: 0.25, gain: 0.6 }, { hz: 230, t60: 0.18, gain: 0.5 }, { hz: 420, t60: 0.12, gain: 0.35 }, { hz: 760, t60: 0.08, gain: 0.25 }], diffuse: { ms: 9, t60: 0.15, level: 0.4 } });
    configureBody();
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (i !== j) bridge.set(i, j, 0.002);
    const proc: DeviceProcessor = {
      at: (f) => c.variation.at(f),
      noteFx(n, id, v) { if (id === 'var') c.fx[n] = v; },
      noteOn(n, vel) {
        const seed = c.seed(n);
        const v = voices.find((x) => x.note === n) ?? voices.find((x) => !x.wg.active) ?? voices.reduce((a, b) => (Math.abs(a.wg.out) < Math.abs(b.wg.out) ? a : b));
        if (v.note !== n) { v.wg.clear(); v.exc.clear(); }
        v.note = n; v.held = true;
        const f = midiToHz(n) * Math.pow(2, c.identity.spread('tuning', n, 1.5) / 1200);
        v.wg.tune({ frequency: f, t60: 5 * Math.pow(0.5, (n - 48) / 24), t60High: 0.6, inharmonicity: 1e-4 * Math.pow(2, (n - 60) / 12), sections: qualityDetail(c.tier, { sketch: 2, play: 6, render: 8 }) });
        v.wg.setDamping(0);
        v.wg.setContact(0.12 + 0.01 * c.v.bipolar('strike'));
        bridge.setPeakGain(Math.max(...voices.map((x) => x.wg.peakGain())));
        v.exc.hammer(vel, { hardness: hardness * (0.9 + 0.2 * c.v.unit('felt')), contactMs: 2.5 * Math.pow(0.5, (n - 60) / 36) });
        mech.trigger({ level: 0.002 + 0.01 * vel * vel, hz: 900 + 600 * c.v.unit('key'), decay: 0.04, click: 0.5, thumpHz: 70 }, seed);
      },
      noteOff(n) {
        for (const v of voices) if (v.note === n && v.held) { v.held = false; v.wg.setDamping(0.9); mech.trigger({ level: 0.002, hz: 400, decay: 0.06 }, n * 7 + 1); }
      },
      panic() { for (const v of voices) { v.wg.clear(); v.exc.clear(); v.note = -1; v.held = false; } body.clear(); mech.clear(); c.mic.clear(); c.variation.reset(); },
      param(id, v) {
        if (c.param(id, v)) { if (id === 'identity') configureBody(); return; }
        if (id === 'hardness') hardness = v; else if (id === 'body') bodyAmt = v;
      },
      render(out, off, frames) {
        for (let i = 0; i < frames; i++) {
          bridge.apply(outs, feed);
          let y = 0;
          for (let k = 0; k < N; k++) {
            const v = voices[k]!;
            if (!v.wg.active && !v.exc.active && feed[k] === 0) { outs[k] = 0; continue; }
            const o = v.wg.process(v.exc.next() + (v.wg.active ? feed[k]! : 0));
            outs[k] = o; y += o;
          }
          c.mic.input(0, y * 0.5);
          c.mic.input(1, body.process(y) * bodyAmt);
          c.mic.input(2, mech.next());
          c.write(out, (off + i) * 2, 0.5);
        }
      },
      getState: () => ({ identity: c.identity.seed }),
    };
    return proc;
  },
};

/** A bowed string: `Waveguide` in contact mode + `Friction`, the bow's speed wavering by an `OrganicModulator`. */
export const bowed: DeviceDefinition = {
  name: 'bowed', role: 'instrument',
  params: [{ id: 'rosin', name: 'ROSIN', min: 0, max: 1, default: 0.5 }, ...shared],
  pages: pages(['rosin']), noteFx: [VARIATION_FX],
  create({ sampleRate: sr }) {
    const c = new Common(sr, 'bowed', 1, 0.8);
    c.mic.setSource(0, { x: 0.4, spread: 0.3 });
    const rad = new Radiator(sr, { size: 0.35, beaming: 0.4, angle: 0.3 });
    const voices = Array.from({ length: 4 }, (_, i) => ({ note: -1, wg: new Waveguide(sr, 30, 4), fr: new Friction(i + 1), wob: new OrganicModulator(sr, { rate: 3, octaves: 3 }), bow: 0, target: 0, a: 0, pressure: 0.5, level: 0 }));
    const follow = 1 - Math.exp(-1 / (0.05 * sr));
    const rel = 1 - Math.exp(-1 / (0.05 * sr));
    let rosin = 0.5;
    const proc: DeviceProcessor = {
      at: (f) => c.variation.at(f),
      noteFx(n, id, v) { if (id === 'var') c.fx[n] = v; },
      noteOn(n, vel) {
        const seed = c.seed(n);
        // The same string if it is still ringing, else the quietest (stealing never depends on order).
        const v = voices.find((x) => x.note === n) ?? voices.reduce((a, b) => (b.level + (b.target > 0 ? 1 : 0) < a.level + (a.target > 0 ? 1 : 0) ? b : a));
        if (v.note !== n) v.wg.clear();
        v.note = n;
        v.wg.tune({ frequency: midiToHz(n) * Math.pow(2, c.identity.spread('tuning', n, 2) / 1200), t60: 1.2, t60High: 0.25 });
        v.wg.setDamping(0);
        v.wg.setContact(0.11 + 0.03 * c.v.unit('contact'));
        v.pressure = 0.25 + 0.6 * vel;
        v.target = 0.12 + 0.3 * vel;
        v.a = 1 - Math.exp(-1 / ((0.09 - 0.07 * vel) * sr));
        v.wob.reseed(seed);
        v.fr.reseed(seed);
      },
      noteOff(n) { for (const v of voices) if (v.note === n) { v.target = 0; v.wg.setDamping(0.5); } },
      panic() { for (const v of voices) { v.wg.clear(); v.bow = 0; v.target = 0; v.note = -1; v.level = 0; } rad.reset(); c.mic.clear(); c.variation.reset(); },
      param(id, v) { if (!c.param(id, v) && id === 'rosin') rosin = v; },
      render(out, off, frames) {
        for (let i = 0; i < frames; i++) {
          let y = 0;
          for (const v of voices) {
            if (v.target === 0 && v.bow === 0 && !v.wg.active) continue;
            v.bow += (v.target - v.bow) * (v.target > 0 ? v.a : rel);
            if (v.target === 0 && v.bow < 1e-6) v.bow = 0;
            const speed = v.bow * (1 + 0.04 * v.wob.next());
            v.fr.pressure = v.pressure; v.fr.rosin = rosin;
            const inject = v.bow > 0 ? v.fr.process(speed, v.wg.contactVelocity()) : 0;
            // The bridge hears the string a travel time later; the bow's own contact noise is heard at once.
            const o = v.wg.process(inject) + 0.08 * inject;
            v.level += (Math.abs(o) - v.level) * follow; if (v.level < 1e-12) v.level = 0;
            y += o;
          }
          c.mic.input(0, rad.process(y));
          c.write(out, (off + i) * 2, 1.2);
        }
      },
      getState: () => ({ identity: c.identity.seed }),
    };
    return proc;
  },
};

/**
 * A reed on a closed pipe: a `Waveguide` with reflection −1 driven at its end by a reed table, blown by a
 * `BreathPerformer` that reports, through a `PlayerModel`, phrases longer than its breath.
 */
export const wind: DeviceDefinition & { readonly players: PlayerModel[] } = {
  name: 'wind', role: 'instrument', players: [],
  params: [{ id: 'stability', name: 'STABLE', min: 0, max: 1, default: 0.7 }, ...shared, PERFORMER_PARAM],
  pages: pages(['stability']), noteFx: [VARIATION_FX],
  create({ sampleRate: sr }) {
    const c = new Common(sr, 'wind', 1, 0.7);
    c.mic.setSource(0, { x: 0.9 });
    const player = new PlayerModel('wind');
    wind.players.push(player);
    let breath = new BreathPerformer(sr, c.identity, { capacity: 6 }, player);
    const bore = new Waveguide(sr, 40, 1);
    const tongue = new Exciter(sr, 30);
    const rad = new Radiator(sr, { size: 0.06, beaming: 0.6, angle: 0.2 });
    let note = -1; let frame = 0;
    const proc: DeviceProcessor = {
      at: (f) => { c.variation.at(f); frame = f; },
      noteFx(n, id, v) { if (id === 'var') c.fx[n] = v; },
      noteOn(n, vel) {
        const seed = c.seed(n);
        if (note < 0) bore.clear();
        note = n;
        bore.tune({ frequency: midiToHz(n), t60: 0.4, t60High: 0.05, reflection: -1 });
        breath.start(0.35 + 0.6 * vel, Math.max(0, Math.min(1, (n - 50) / 36)), { note: n, frame }, seed);
        tongue.noise(0.3 + 0.5 * vel, { ms: 12, hz: 2500, seed });
      },
      noteOff(n) { if (n === note) { breath.stop(); note = -1; } },
      panic() { breath.reset(); bore.clear(); tongue.clear(); rad.reset(); c.mic.clear(); c.variation.reset(); note = -1; },
      param(id, v) {
        if (c.param(id, v)) { if (id === 'identity') breath = new BreathPerformer(sr, c.identity, { capacity: 6 }, player); return; }
        if (id === 'performer') player.mode = performerMode(v);
      },
      render(out, off, frames) {
        for (let i = 0; i < frames; i++) {
          const p = breath.next();
          let y = 0;
          if (p > 0 || bore.active) {
            // Reed (after Cook's clarinet): the pressure difference sets how far the reed lets air through.
            const pd = bore.peek() - p;
            let r = 0.7 - 0.3 * pd; r = r < -1 ? -1 : r > 1 ? 1 : r;
            const t = tongue.next();
            // What leaves the bell, plus the mouthpiece's own sound (air and tongue), heard at once.
            y = bore.process(p + pd * r - bore.peek() + 0.02 * t) + 0.03 * (p * r + t);
          }
          c.mic.input(0, rad.process(y));
          c.write(out, (off + i) * 2, 0.35);
        }
      },
      getState: () => ({ identity: c.identity.seed }),
    };
    return proc;
  },
};

/**
 * A section of four plucked players (`Ensemble`): each its own string, onset, tuning and vibrato, seated
 * across a `MicPair`. QUALITY renders fewer players; their decisions do not change.
 */
export const section: DeviceDefinition = {
  name: 'section', role: 'instrument',
  params: [{ id: 'vibrato', name: 'VIBRATO', min: 0, max: 1, default: 0.5 }, ...shared],
  pages: pages(['vibrato']), noteFx: [VARIATION_FX],
  create({ sampleRate: sr }) {
    const P = 4;
    const c = new Common(sr, 'section', P, 3);
    let ens = new Ensemble(sr, c.identity, { players: P, order: [0, 2, 1, 3], physical: { sketch: 2, play: 4, render: 4 } });
    const seat = () => { for (let i = 0; i < P; i++) c.mic.setSource(i, { x: 0.5 + 0.4 * ens.players[i]!.pan }); };
    seat();
    const ply = Array.from({ length: P }, () => ({ note: -1, wg: new Waveguide(sr, 30, 1), exc: new Exciter(sr, 10), wait: -1, vel: 0, hz: 220 }));
    const delays = new Float64Array(P);
    let vib = 0.5;
    const proc: DeviceProcessor = {
      at: (f) => c.variation.at(f),
      noteFx(n, id, v) { if (id === 'var') c.fx[n] = v; },
      noteOn(n, vel) {
        const seed = c.seed(n);
        ens.onsets(seed, delays);
        for (let i = 0; i < P; i++) {
          const p = ply[i]!;
          if (p.note !== n && p.note >= 0 && p.wg.active) p.wg.setDamping(0.6);
          p.note = n; p.hz = midiToHz(n); p.vel = vel * ens.players[i]!.dynamics;
          p.wait = Math.round((delays[i]! / 1000) * sr);
        }
      },
      noteOff(n) { for (const p of ply) if (p.note === n) p.wg.setDamping(0.7); },
      panic() { for (const p of ply) { p.wg.clear(); p.exc.clear(); p.wait = -1; p.note = -1; } c.mic.clear(); c.variation.reset(); },
      param(id, v) {
        if (c.param(id, v)) { if (id === 'identity') { ens = new Ensemble(sr, c.identity, { players: P, order: [0, 2, 1, 3], physical: { sketch: 2, play: 4, render: 4 } }); seat(); } return; }
        if (id === 'vibrato') vib = v;
      },
      render(out, off, frames) {
        const live = ens.rendered(c.tier);
        for (let i = 0; i < frames; i++) {
          ens.vibrato = vib;
          ens.next();
          for (let k = 0; k < P; k++) {
            const p = ply[k]!;
            if (p.wait === 0) {
              // Every player's onset happens at every QUALITY: a player without its own model (SKETCH)
              // plucks one of the rendered strings instead (§16.2: fewer physical models, same decisions).
              const host = k < live ? p : ply[k % live]!;
              if (k < live) { p.wg.tune({ frequency: p.hz, t60: 1.5, t60High: 0.2 }); p.wg.setDamping(0); }
              host.exc.pluck(p.vel, { width: 0.6, position: 0.2, period: sr / p.hz });
            }
            if (p.wait >= 0) p.wait--;
          }
          for (let k = 0; k < live; k++) {
            const p = ply[k]!;
            if (!p.wg.active && !p.exc.active) continue;
            p.wg.setFrequency(p.hz * Math.pow(2, ens.cents(k) / 1200));
            const e = p.exc.next();
            c.mic.input(k, (p.wg.process(e) + 0.3 * e) * (P / live));
          }
          c.write(out, (off + i) * 2, 0.4);
        }
      },
      getState: () => ({ identity: c.identity.seed }),
    };
    return proc;
  },
};

export const FIXTURES: readonly DeviceDefinition[] = [struck, string, bowed, wind, section];
