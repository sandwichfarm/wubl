import { Fft, clamp, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * Convolution reverb on synthetic rooms. The impulse response is generated here (deterministic, seeded noise with
 * an exponential decay of exactly DECAY seconds RT60, damping that darkens it over time while keeping the
 * broadband decay rate, and per-ROOM early reflections and build-up) — no recorded impulse responses are bundled.
 *
 * Engine: two uniformly partitioned FFT convolvers, mono in (L+R)/2, stereo out. HEAD (256-frame blocks) covers the
 * first 4096 frames of the response, TAIL (2048-frame blocks) the rest; TAIL's multiply-adds are spread across its
 * block so no render pays for a whole 2048-frame block at once. Every buffer is allocated in `create`.
 *
 * Changing ROOM, DECAY, DAMPING or PREDELAY rebuilds the response off to the side, a slice per render (generate,
 * then transform a few partitions per block, into a second set of spectra), then crossfades to it over 4096 frames.
 * Nothing allocates while rendering, and nothing clicks; a new response takes about 0.2–1 s to arrive.
 *
 * Latency: HEAD's 256-frame block delays the wet signal; it is taken out of PREDELAY, so the reverb starts at
 * max(PREDELAY, 256 frames). The dry path is not delayed (MIX 0 is the input bit for bit), so there is nothing for
 * the host to compensate: `LATENCY` is 0.
 */

export const LATENCY = 0;
/** The wet path's fixed delay, frames (the shortest effective pre-delay). */
export const WET_DELAY = 256;
const HEAD_B = 256, HEAD_LEN = 4096, TAIL_B = 2048, CHUNK = 256;
export const MAX_DECAY = 6;
const MAX_PRE_MS = 100;
const ROOMS = ['ROOM', 'HALL', 'PLATE'] as const;

/** Uniformly partitioned convolver with two sets of response spectra (for crossfades). Mono in, stereo out. */
class Stage {
  readonly K: number; private readonly N: number; private readonly fft: Fft;
  private readonly re: Float32Array; private readonly im: Float32Array; private readonly inBuf: Float32Array;
  private readonly hRe: Float32Array; private readonly hIm: Float32Array; private hp = 0;
  pos = 0;
  readonly sets: { lRe: Float32Array; lIm: Float32Array; rRe: Float32Array; rIm: Float32Array; aLr: Float64Array; aLi: Float64Array; aRr: Float64Array; aRi: Float64Array; outL: Float32Array; outR: Float32Array; tailL: Float32Array; tailR: Float32Array; parts: number; on: boolean; cursor: number }[];
  readonly yl = [0, 0]; readonly yr = [0, 0];
  constructor(readonly B: number, readonly maxP: number) {
    this.N = 2 * B; this.K = B + 1; this.fft = new Fft(this.N);
    this.re = new Float32Array(this.N); this.im = new Float32Array(this.N); this.inBuf = new Float32Array(B);
    this.hRe = new Float32Array(maxP * this.K); this.hIm = new Float32Array(maxP * this.K);
    const f = () => new Float32Array(maxP * this.K), d = () => new Float64Array(this.K), b = () => new Float32Array(B);
    this.sets = [0, 1].map(() => ({ lRe: f(), lIm: f(), rRe: f(), rIm: f(), aLr: d(), aLi: d(), aRr: d(), aRi: d(), outL: b(), outR: b(), tailL: b(), tailR: b(), parts: 0, on: false, cursor: 1 }));
  }
  /** Transform partition `p` of set `s`: h[start + p·B + i] (indices below `from` read as 0), scaled by `g`. */
  loadPart(s: number, p: number, srcL: Float32Array, srcR: Float32Array, len: number, start: number, from: number, g: number): void {
    const { B, N, K, re, im } = this; const set = this.sets[s]!;
    for (let i = 0; i < N; i++) { const k = start + p * B + i; const ok = i < B && k >= from && k < len; re[i] = ok ? srcL[k]! : 0; im[i] = ok ? srcR[k]! : 0; }
    this.fft.transform(re, im);
    const o = p * K;
    for (let k = 0; k < K; k++) {
      const zr = re[k]!, zi = im[k]!, j = (N - k) % N, nr = re[j]!, ni = im[j]!;
      set.lRe[o + k] = 0.5 * g * (zr + nr); set.lIm[o + k] = 0.5 * g * (zi - ni);
      set.rRe[o + k] = 0.5 * g * (zi + ni); set.rIm[o + k] = -0.5 * g * (zr - nr);
    }
  }
  clear(): void { this.hRe.fill(0); this.hIm.fill(0); this.inBuf.fill(0); }
  enable(s: number, parts: number): void {
    const set = this.sets[s]!; set.parts = parts; set.on = parts > 0; set.cursor = 1;
    set.aLr.fill(0); set.aLi.fill(0); set.aRr.fill(0); set.aRi.fill(0); set.outL.fill(0); set.outR.fill(0); set.tailL.fill(0); set.tailR.fill(0);
  }
  private mac(s: number, slotBase: number, p: number): void {
    const set = this.sets[s]!, K = this.K, o = p * K, hRe = this.hRe, hIm = this.hIm;
    const { lRe, lIm, rRe, rIm, aLr, aLi, aRr, aRi } = set;
    const slot = ((slotBase + p) % this.maxP) * K;
    for (let k = 0; k < K; k++) {
      const xr = hRe[slot + k]!, xi = hIm[slot + k]!;
      const a = lRe[o + k]!, b = lIm[o + k]!, c = rRe[o + k]!, d = rIm[o + k]!;
      aLr[k]! += xr * a - xi * b; aLi[k]! += xr * b + xi * a; aRr[k]! += xr * c - xi * d; aRi[k]! += xr * d + xi * c;
    }
  }
  /** Accumulate partitions up to (not including) `to` for the next block. */
  private advance(s: number, to: number): void {
    const set = this.sets[s]!; const next = (this.hp + this.maxP - 1) % this.maxP;
    for (; set.cursor < Math.min(to, set.parts); set.cursor++) this.mac(s, next, set.cursor);
  }
  process(x: number): void {
    const pos = this.pos;
    for (let s = 0; s < 2; s++) { const set = this.sets[s]!; this.yl[s] = set.on ? set.outL[pos]! : 0; this.yr[s] = set.on ? set.outR[pos]! : 0; }
    this.inBuf[pos] = x;
    this.pos = pos + 1;
    if (this.pos === this.B) { this.pos = 0; this.block(); return; }
    if (this.pos % CHUNK === 0) {
      const calls = this.B / CHUNK - 1, c = this.pos / CHUNK;
      for (let s = 0; s < 2; s++) { const set = this.sets[s]!; if (set.on) this.advance(s, 1 + Math.ceil(((set.parts - 1) * c) / calls)); }
    }
  }
  private block(): void {
    const { B, N, K, re, im } = this;
    this.hp = (this.hp + this.maxP - 1) % this.maxP;
    re.fill(0); im.fill(0); re.set(this.inBuf);
    this.fft.transform(re, im);
    const slot = this.hp * K;
    for (let k = 0; k < K; k++) { this.hRe[slot + k] = re[k]!; this.hIm[slot + k] = im[k]!; }
    for (let s = 0; s < 2; s++) {
      const set = this.sets[s]!; if (!set.on) continue;
      // hp is now the slot `advance` was aiming at: finish the partitions it has not reached, then partition 0.
      for (; set.cursor < set.parts; set.cursor++) this.mac(s, this.hp, set.cursor);
      this.mac(s, this.hp, 0);
      const { aLr, aLi, aRr, aRi } = set;
      for (let k = 0; k <= B; k++) { re[k] = aLr[k]! - aRi[k]!; im[k] = aLi[k]! + aRr[k]!; }
      for (let k = 1; k < B; k++) { re[N - k] = aLr[k]! + aRi[k]!; im[N - k] = aRr[k]! - aLi[k]!; }
      this.fft.transform(re, im, true);
      for (let i = 0; i < B; i++) { set.outL[i] = re[i]! + set.tailL[i]!; set.tailL[i] = re[i + B]!; set.outR[i] = im[i]! + set.tailR[i]!; set.tailR[i] = im[i + B]!; }
      aLr.fill(0); aLi.fill(0); aRr.fill(0); aRi.fill(0); set.cursor = 1;
    }
  }
}

/** Linear ramp that lands exactly on its target. */
class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  set(t: number, snap = false): void {
    if (snap) { this.value = this.target = t; this.left = 0; return; }
    if (t === this.target && this.left === 0) return;
    this.target = t; this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number { if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.inc; return this.value; }
}

export const params: readonly ParamSpec[] = [
  { id: 'room', name: 'ROOM', min: 0, max: 2, default: 1, step: 1, options: ROOMS },
  { id: 'decay', name: 'DECAY', min: 0.2, max: MAX_DECAY, default: 1.8, step: 0.01, curve: 'exp', unit: 's' },
  { id: 'damp', name: 'DAMPING', min: 0, max: 100, default: 40, unit: '%' },
  { id: 'predelay', name: 'PREDELAY', min: 0, max: MAX_PRE_MS, default: 12, unit: 'ms' },
  { id: 'width', name: 'WIDTH', min: 0, max: 200, default: 100, unit: '%' },
  { id: 'mix', name: 'MIX', min: 0, max: 100, default: 30, unit: '%' },
];

interface Shape { room: number; decay: number; damp: number; predelay: number }

/**
 * Fill `ir` (two channels) with the response for `shape`, frames [from, to). Returns the energy added per channel.
 * Deterministic: the same shape gives the same response, whatever the slicing.
 */
function generate(sr: number, s: Shape, irL: Float32Array, irR: Float32Array, st: { n: number; pre: number; lp: number[]; rng: number[] }, from: number, to: number, e: number[]): void {
  const n = st.n, pre = st.pre, damp = s.damp;
  const build = s.room === 0 ? 0.004 : s.room === 1 ? 0.02 : 0.001; // seconds for the diffuse field to build up
  const dampScale = s.room === 2 ? 0.5 : 1;
  for (let c = 0; c < 2; c++) {
    const ir = c ? irR : irL;
    let lp = st.lp[c]!, x = st.rng[c]! >>> 0;
    for (let i = from; i < to; i++) {
      x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
      const w = x / 2147483648 - 1;
      const t = i / n;
      const a = 1 - clamp(0.05 + damp * dampScale * 0.9 * t, 0, 0.98);
      lp += a * (w - lp);
      // Keep the broadband energy decaying at exactly 60 dB per n frames while the one-pole darkens it.
      const v = lp * Math.exp((-6.9 * i) / n) * Math.sqrt((2 - a) / a) * (1 - Math.exp(-i / (build * sr)));
      ir[pre + i] = v; e[c]! += v * v;
    }
    st.lp[c] = lp; st.rng[c] = x;
  }
}

/** Early reflections for ROOM (0) and HALL (1): a few seeded taps after the pre-delay, added once generation ends. */
function reflections(sr: number, s: Shape, irL: Float32Array, irR: Float32Array, pre: number, e: number[], len: number): void {
  if (s.room === 2) return;
  const count = s.room === 0 ? 8 : 12, span = s.room === 0 ? 0.022 : 0.06;
  let x = 0x2545f491;
  for (let c = 0; c < 2; c++) {
    const ir = c ? irR : irL;
    for (let k = 0; k < count; k++) {
      x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
      const at = pre + Math.round((0.002 + span * ((k + (x / 4294967296)) / count)) * sr);
      if (at >= len) continue;
      const amp = 0.08 * (1 - k / (count + 2)) * (x & 1 ? 1 : -1);
      e[c]! += (ir[at]! + amp) ** 2 - ir[at]! ** 2; ir[at]! += amp;
    }
  }
}

export const definition: DeviceDefinition = {
  name: 'fx-convolve',
  role: 'effect',
  color: '#9B7BFF',
  params,
  pages: [
    { name: 'SPACE', params: ['room', 'decay', 'damp', 'predelay'] },
    { name: 'OUT', params: ['width', 'mix'] },
  ],
  create({ sampleRate: sr }) {
    const maxLen = Math.ceil(sr * (MAX_DECAY + MAX_PRE_MS / 1000)) + 16;
    const irL = new Float32Array(maxLen), irR = new Float32Array(maxLen);
    const head = new Stage(HEAD_B, HEAD_LEN / HEAD_B);
    const tailStart = TAIL_B - WET_DELAY; // tail partition m reads h[m + tailStart], from h index HEAD_LEN on
    const tail = new Stage(TAIL_B, Math.ceil((maxLen - tailStart) / TAIL_B) + 1);
    const want: Shape = { room: 1, decay: 1.8, damp: 0.4, predelay: 12 };
    const built: Shape = { room: -1, decay: 0, damp: 0, predelay: 0 };
    // Rebuild state.
    const st = { n: 0, pre: 0, lp: [0, 0], rng: [0, 0] };
    const e = [0, 0];
    let len = 0, phase: 'idle' | 'gen' | 'load' | 'ready' | 'wait' | 'fade' = 'idle', genAt = 0, loadAt = 0, gain = 1;
    let active = 0, fadeAt = 0;
    const FADE = 4096;
    const begin = (): void => {
      Object.assign(built, want);
      st.n = Math.max(1, Math.round(want.decay * sr)); st.pre = Math.max(0, Math.round((want.predelay / 1000) * sr) - WET_DELAY);
      st.lp[0] = st.lp[1] = 0; st.rng[0] = 0x9e3779b9; st.rng[1] = 0x7f4a7c15; e[0] = e[1] = 0;
      len = Math.min(maxLen, st.pre + st.n);
      irL.fill(0, 0, st.pre); irR.fill(0, 0, st.pre);
      phase = 'gen'; genAt = 0; loadAt = 0;
    };
    const headParts = (): number => Math.ceil(Math.min(len, HEAD_LEN) / HEAD_B);
    const tailParts = (): number => (len > HEAD_LEN ? Math.ceil((len - tailStart) / TAIL_B) : 0);
    /** One slice of work; returns true when the new response is fully loaded into set `1 − active`. */
    const step = (genBudget: number, loadBudget: number): boolean => {
      const s = 1 - active;
      if (phase === 'gen') {
        const to = Math.min(st.n, genAt + genBudget);
        generate(sr, built, irL, irR, st, genAt, Math.min(to, len - st.pre), e); genAt = to;
        if (genAt >= st.n || genAt >= len - st.pre) { reflections(sr, built, irL, irR, st.pre, e, len); gain = 1 / Math.sqrt(Math.max(e[0]!, e[1]!, 1e-12)); phase = 'load'; }
        return false;
      }
      if (phase === 'load') {
        const hp = headParts(), tp = tailParts();
        for (let k = 0; k < loadBudget && loadAt < hp + tp; k++, loadAt++) {
          if (loadAt < hp) head.loadPart(s, loadAt, irL, irR, len, 0, 0, gain);
          else tail.loadPart(s, loadAt - hp, irL, irR, len, tailStart, HEAD_LEN, gain);
        }
        if (loadAt >= hp + tp) { phase = 'ready'; return true; }
      }
      return false;
    };
    const buildNow = (): void => {
      active = 1; begin(); while (!step(1 << 30, 1 << 30)) { /* until loaded into set 0 */ }
      active = 0; head.enable(0, headParts()); tail.enable(0, tailParts()); head.enable(1, 0); tail.enable(1, 0); phase = 'idle';
    };
    buildNow();
    const width = new Ramp(1, 30, sr), mix = new Ramp(0.3, 20, sr);
    let started = false;
    const shapeParam = (k: keyof Shape, v: number): void => {
      want[k] = v;
      if (!started) { if (built[k] !== v) buildNow(); }
    };
    return {
      param(id, v) {
        switch (id) {
          case 'room': shapeParam('room', clamp(Math.round(v), 0, 2)); break;
          case 'decay': shapeParam('decay', clamp(v, 0.2, MAX_DECAY)); break;
          case 'damp': shapeParam('damp', clamp(v, 0, 100) / 100); break;
          case 'predelay': shapeParam('predelay', clamp(v, 0, MAX_PRE_MS)); break;
          case 'width': width.set(clamp(v, 0, 200) / 100, !started); break;
          case 'mix': mix.set(clamp(v, 0, 100) / 100, !started); break;
        }
      },
      panic() {
        // Silence the tails; a crossfade in flight lands on the new response.
        if (phase === 'wait' || phase === 'fade') { active = 1 - active; phase = 'idle'; }
        for (const st2 of [head, tail]) { st2.clear(); st2.enable(1 - active, 0); st2.enable(active, st2.sets[active]!.parts); }
      },
      getState() { return null; },
      render(out, off, frames, ctx) {
        started = true;
        const changed = want.room !== built.room || want.decay !== built.decay || want.damp !== built.damp || want.predelay !== built.predelay;
        if (phase === 'idle' && changed) begin();
        else if ((phase === 'gen' || phase === 'load') && changed) begin(); // restart with the latest values
        if (phase === 'gen' || phase === 'load') step(16384, 3);
        const inp = ctx.input;
        let old = active, nu = 1 - active;
        for (let i = 0; i < frames; i++) {
          const j = (off + i) * 2;
          const xl = inp ? inp[j]! : 0, xr = inp ? inp[j + 1]! : 0;
          if (tail.pos === 0) {
            if (phase === 'ready') { head.enable(nu, headParts()); tail.enable(nu, tailParts()); phase = 'wait'; fadeAt = 0; }
          }
          const x = (xl + xr) * 0.5;
          head.process(x); tail.process(x);
          let wl = head.yl[old]! + tail.yl[old]!, wr = head.yr[old]! + tail.yr[old]!;
          if (phase === 'wait' || phase === 'fade') {
            fadeAt++;
            if (phase === 'wait' && fadeAt >= 2 * TAIL_B) { phase = 'fade'; fadeAt = 0; }
            if (phase === 'fade') {
              const f = Math.min(1, fadeAt / FADE);
              wl += f * (head.yl[nu]! + tail.yl[nu]! - wl); wr += f * (head.yr[nu]! + tail.yr[nu]! - wr);
              if (fadeAt >= FADE) { head.enable(old, 0); tail.enable(old, 0); active = nu; old = nu; nu = 1 - nu; phase = 'idle'; }
            }
          }
          const w = width.next(), m = mix.next();
          if (w !== 1) { const mid = (wl + wr) * 0.5, side = (wl - wr) * 0.5 * w; wl = mid + side; wr = mid - side; }
          out[j] = xl + m * (wl - xl); out[j + 1] = xr + m * (wr - xr);
        }
      },
    };
  },
};
