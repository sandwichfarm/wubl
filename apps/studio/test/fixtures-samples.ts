/** Synthetic samples with known answers, for the characterisation, search and keymap tests. Interleaved stereo, 48 kHz. */
export const SR = 48000;

/** Deterministic noise. */
export function rng(seed = 1): () => number {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return (s / 4294967296) * 2 - 1; };
}

function stereo(mono: Float32Array, lead = 0, tail = 0): Float32Array {
  const n = mono.length + lead + tail;
  const out = new Float32Array(n * 2);
  for (let i = 0; i < mono.length; i++) { out[(i + lead) * 2] = mono[i]!; out[(i + lead) * 2 + 1] = mono[i]!; }
  return out;
}

export function kick(f1 = 50, ms = 450, opts: { lead?: number; tail?: number } = {}): Float32Array {
  const n = Math.round((SR * ms) / 1000), m = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, f = f1 + (f1 * 3 - f1) * Math.exp(-t * 40);
    ph += (2 * Math.PI * f) / SR;
    m[i] = Math.sin(ph) * Math.exp(-t * 7) * 0.9 * Math.min(1, i / 24);
  }
  return stereo(m, opts.lead ?? 0, opts.tail ?? 0);
}

export function hat(ms = 70, seed = 3): Float32Array {
  const n = Math.round((SR * ms) / 1000), m = new Float32Array(n), r = rng(seed);
  let prev = 0;
  for (let i = 0; i < n; i++) { const x = r(); m[i] = (x - prev) * 0.5 * Math.exp((-i / SR) * 60); prev = x; }
  return stereo(m);
}

export function snare(ms = 220, seed = 5): Float32Array {
  const n = Math.round((SR * ms) / 1000), m = new Float32Array(n), r = rng(seed);
  // Noise through a one-pole low-pass at about 4 kHz, plus the drum's body at 190 Hz.
  let lp = 0;
  for (let i = 0; i < n; i++) { const t = i / SR; lp += 0.42 * (r() - lp); m[i] = (lp * 1.2 * Math.exp(-t * 18) + Math.sin(2 * Math.PI * 190 * t) * 0.4 * Math.exp(-t * 30)) * Math.min(1, i / 12); }
  return stereo(m);
}

/** A band-limited saw at `hz` (sum of harmonics below 12 kHz), `amp` peak-ish, attack and release in ms. */
export function tone(hz: number, seconds: number, opts: { amp?: number; attack?: number; noise?: number; seed?: number; cut?: number } = {}): Float32Array {
  const n = Math.round(SR * seconds), m = new Float32Array(n), amp = opts.amp ?? 0.5, att = Math.max(1, ((opts.attack ?? 5) * SR) / 1000);
  const H = Math.max(1, Math.floor((opts.cut ?? 12000) / hz)), r = rng(opts.seed ?? 7);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let s = 0;
    for (let h = 1; h <= H; h++) s += Math.sin(2 * Math.PI * hz * h * t) / h;
    const env = Math.min(1, i / att) * Math.min(1, (n - i) / (SR * 0.02));
    m[i] = s * 0.55 * amp * env + (opts.noise ? r() * opts.noise : 0);
  }
  return stereo(m);
}

/** Two bars of four-on-the-floor with off-beat hats at `bpm`. */
export function drumLoop(bpm = 120): Float32Array {
  const beat = Math.round((60 / bpm) * SR), n = beat * 8, out = new Float32Array(n * 2);
  const k = kick(), h = hat();
  const add = (src: Float32Array, at: number) => { for (let i = 0; i < src.length && at * 2 + i < out.length; i++) out[at * 2 + i]! += src[i]!; };
  for (let b = 0; b < 8; b++) { add(k, b * beat); add(h, b * beat + (beat >> 1)); }
  return out;
}
