/**
 * The page's music: five stems of the demo song (rendered by wubl, see scripts/homepage-stems.mjs), looped in
 * sync. Scenes bring layers in and out on the next bar, the way a launch waits for the bar in the studio.
 * Nothing loads or plays until the visitor turns SOUND on.
 */
export type Layer = 'air' | 'drums' | 'bass' | 'keys' | 'lead';
export const LAYERS: readonly Layer[] = ['air', 'drums', 'bass', 'keys', 'lead'];

/** What plays in each scene (0 ring … 8 foot). */
const MIXES: readonly (readonly Layer[])[] = [
  ['air'],
  ['air', 'drums'],
  ['air', 'drums', 'bass'],
  ['air', 'drums', 'bass', 'keys'],
  ['air', 'drums', 'bass', 'keys'],
  ['air', 'drums', 'bass', 'keys'],
  ['air', 'drums', 'bass', 'keys', 'lead'],
  ['air', 'keys'],
  ['air', 'keys', 'lead'],
];

interface Meta { bpm: number; loop: number; pad: number; bars: [number, number] }

export class Sound {
  ctx: AudioContext | null = null;
  meta: Meta | null = null;
  private t0 = 0;
  private gains = new Map<Layer, GainNode>();
  private meters = new Map<Layer, AnalyserNode>();
  private buf = new Float32Array(1024);
  private bus!: GainNode;
  private send: GainNode | null = null;
  private sent = -1;
  private soloed: Layer | null = null;
  /** The scene the music is playing, and the one the page wants (it switches on the next bar). */
  active = 0;
  wanted = 0;
  private clickUntil = -1;
  private nextClick = 0;
  private timer = 0;

  get on(): boolean { return this.ctx?.state === 'running'; }
  get bar(): number { return this.meta ? 4 * 60 / this.meta.bpm : 4 * 60 / 88; }

  /** Seconds since the loop started, on the audio clock (null until sound is on). */
  time(): number | null { return this.ctx && this.on && this.gains.size ? Math.max(0, this.ctx.currentTime - this.t0) : null; }

  async toggle(): Promise<boolean> {
    if (!this.ctx) await this.start();
    else if (this.on) await this.ctx.suspend();
    else await this.ctx.resume();
    return this.on;
  }

  private async start(): Promise<void> {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const meta = (await (await fetch('/stems/stems.json')).json()) as Meta;
    this.meta = meta;
    const master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
    this.bus = ctx.createGain(); this.bus.connect(master);
    // One shared return, as the MIX scene describes: a synthetic hall fed by a send the scroll opens.
    const verb = ctx.createConvolver(); verb.buffer = hall(ctx, 3.2);
    const ret = ctx.createGain(); ret.gain.value = 0.55;
    const send = ctx.createGain(); send.gain.value = 0;
    send.connect(verb).connect(ret).connect(this.bus);
    const buffers = await Promise.all(LAYERS.map(async (l) => ctx.decodeAudioData(await (await fetch(`/stems/${l}.mp3`)).arrayBuffer())));
    this.t0 = ctx.currentTime + 0.1;
    buffers.forEach((b, i) => {
      const l = LAYERS[i]!;
      const src = ctx.createBufferSource();
      src.buffer = b; src.loop = true; src.loopStart = meta.pad; src.loopEnd = meta.pad + meta.loop;
      const g = ctx.createGain(); g.gain.value = 0;
      const an = ctx.createAnalyser(); an.fftSize = 1024;
      src.connect(g); g.connect(this.bus); g.connect(an);
      if (l !== 'drums' && l !== 'bass') g.connect(send);
      src.start(this.t0, meta.pad);
      this.gains.set(l, g); this.meters.set(l, an);
    });
    this.send = send;
    this.active = -1;
    this.timer = window.setInterval(() => this.tick(), 25);
    await ctx.resume();
  }

  /** Called by the page as the scroll moves between scenes. */
  want(scene: number): void { this.wanted = scene; }

  /** 0…1: how far the MIX scene's send is open. */
  setSend(amount: number): void {
    if (!this.ctx || !this.send || amount === this.sent) return;
    this.sent = amount;
    this.send.gain.setTargetAtTime(amount * 0.9, this.ctx.currentTime, 0.08);
  }

  /** Hovering a module tile solos the layer it plays; null releases it. */
  solo(l: Layer | null): void {
    this.soloed = l;
    if (this.ctx) this.apply(this.active, this.ctx.currentTime);
  }

  level(l: Layer): number {
    const an = this.meters.get(l);
    if (!an || !this.on) return 0;
    an.getFloatTimeDomainData(this.buf);
    let s = 0; for (const v of this.buf) s += v * v;
    return Math.min(1, Math.sqrt(s / this.buf.length) * 4);
  }

  latency(): number { return this.ctx ? ((this.ctx.outputLatency || 0) + this.ctx.baseLatency) * 1000 : 0; }

  private apply(scene: number, at: number): void {
    if (!this.gains.size) return;
    const mix = MIXES[Math.max(0, scene)] ?? MIXES[0]!;
    const duck = scene === 5 ? 0.45 : 1;
    for (const l of LAYERS) {
      const on = this.soloed ? l === this.soloed : mix.includes(l);
      this.gains.get(l)!.gain.setTargetAtTime(on ? duck : 0, at, this.soloed ? 0.03 : 0.012);
    }
    this.clickUntil = scene === 5 ? Infinity : -1;
  }

  private tick(): void {
    const ctx = this.ctx; if (!ctx || !this.meta || !this.gains.size) return;
    const now = ctx.currentTime, bar = this.bar, beat = bar / 4;
    if (this.wanted !== this.active) {
      // Launch on the next bar line, like the studio's LAUNCH quantum (start at once the first time).
      const at = this.active < 0 ? now : this.t0 + Math.ceil((now - this.t0 + 0.03) / bar) * bar;
      if (at - now < 0.1) { this.apply(this.wanted, at); this.active = this.wanted; }
    }
    // The ENGINE scene's metronome: a click on every beat, on the same clock as the stems.
    if (this.clickUntil > now) {
      if (this.nextClick < now) this.nextClick = this.t0 + Math.ceil((now - this.t0) / beat) * beat;
      while (this.nextClick < now + 0.12) {
        const accent = Math.round((this.nextClick - this.t0) / beat) % 4 === 0;
        click(ctx, this.bus, this.nextClick, accent);
        this.nextClick += beat;
      }
    } else this.nextClick = 0;
  }

  dispose(): void { clearInterval(this.timer); void this.ctx?.close(); }
}

function click(ctx: AudioContext, dest: AudioNode, t: number, accent: boolean): void {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1760 : 1320;
  g.gain.setValueAtTime(accent ? 0.22 : 0.13, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g).connect(dest); o.start(t); o.stop(t + 0.06);
}

/** A seeded noise hall (deterministic, like everything else wubl renders). */
function hall(ctx: AudioContext, seconds: number): AudioBuffer {
  const n = Math.round(ctx.sampleRate * seconds), b = ctx.createBuffer(2, n, ctx.sampleRate);
  let seed = 0x9e3779b9;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 0xffffffff) * 2 - 1; };
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = rnd() * Math.pow(1 - i / n, 3.2); }
  return b;
}
