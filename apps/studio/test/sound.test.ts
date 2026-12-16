import { describe, expect, it } from 'vitest';
import { BriefError, durationOf, MAX_FAMILY, normaliseBrief, parseNote, promptOf, soundsIn, type SoundBrief } from '../src/sound/brief.ts';
import { feasibility, parseCapabilities, type SoundCapabilities, type SoundRequest } from '../src/sound/provider.ts';
import { makeOne, ProceduralProvider, synthesise } from '../src/sound/procedural.ts';
import { checkPcm, DecodeError, decodeDelivered, parseWav, resample, toStudio, wavBytes } from '../src/sound/codec.ts';
import { ElevenLabsProvider } from '../src/sound/remote.ts';
import { characterise } from '../src/analysis/sample.ts';

const RATE = 48000;

const req = (b: SoundBrief, seed = 1234, count = b.candidates): SoundRequest => {
  const { prompt, negative } = promptOf(b);
  return { brief: b, prompt, negative, count, duration_seconds: durationOf(b), seed, idempotency_key: 'k1' };
};

const interleave = (chs: Float32Array[]): Float32Array => {
  const n = chs[0]!.length, out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { out[i * 2] = chs[0]![i]!; out[i * 2 + 1] = (chs[1] ?? chs[0]!)[i]!; }
  return out;
};

/** A hand-built PCM WAV (integer or float) so the parser is tested against bytes it did not write. */
function wav(o: { format: number; bits: number; channels: number; rate: number; frames: number; sample: (i: number, c: number) => number; extensible?: boolean }): Uint8Array {
  const bps = o.bits / 8, data = o.frames * o.channels * bps;
  const fmtLen = o.extensible ? 40 : 16;
  const buf = new ArrayBuffer(12 + 8 + fmtLen + 8 + data);
  const d = new DataView(buf);
  const w = (at: number, s: string) => { for (let i = 0; i < 4; i++) d.setUint8(at + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); d.setUint32(4, buf.byteLength - 8, true); w(8, 'WAVE');
  w(12, 'fmt '); d.setUint32(16, fmtLen, true);
  d.setUint16(20, o.extensible ? 0xfffe : o.format, true); d.setUint16(22, o.channels, true);
  d.setUint32(24, o.rate, true); d.setUint32(28, o.rate * o.channels * bps, true); d.setUint16(32, o.channels * bps, true); d.setUint16(34, o.bits, true);
  if (o.extensible) { d.setUint16(36, 22, true); d.setUint16(38, o.bits, true); d.setUint32(40, 0, true); d.setUint16(44, o.format, true); }
  const da = 20 + fmtLen;
  w(da, 'data'); d.setUint32(da + 4, data, true);
  let p = da + 8;
  for (let i = 0; i < o.frames; i++) for (let c = 0; c < o.channels; c++) {
    const v = o.sample(i, c);
    if (o.format === 3) { if (o.bits === 32) d.setFloat32(p, v, true); else d.setFloat64(p, v, true); }
    else if (o.bits === 16) d.setInt16(p, Math.round(v * 32767), true);
    else if (o.bits === 24) { const x = Math.round(v * 8388607); d.setUint8(p, x & 0xff); d.setUint8(p + 1, (x >> 8) & 0xff); d.setInt8(p + 2, x >> 16); }
    p += bps;
  }
  return new Uint8Array(buf);
}
const sine = (hz: number, rate: number) => (i: number) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate);

describe('sound brief', () => {
  it('fills defaults', () => {
    const b = normaliseBrief({ description: 'A soft felt mallet on a ceramic bowl. Warm.' });
    expect(b.type).toBe('one-shot');
    expect(b.name).toBe('A soft felt mallet on a ceramic bowl');
    expect(b.candidates).toBe(4);
    expect(b.musical.tuning_hz).toBe(440);
    expect(b.musical.root).toBeUndefined();
    expect(b.output).toEqual({ sample_rate: 48000, channels: 1, format: 'wav' });
    expect(b.constraints).toEqual({});
    expect(b.character).toEqual([]);
    expect(durationOf(b)).toBe(1.5);
    expect(soundsIn(b)).toBe(4);
  });

  it('reads flat and nested forms the same', () => {
    const flat = normaliseBrief({ type: 'pitched-one-shot', description: 'bell', root_note: 'D#4', duration_seconds: 2, dry: true, isolated: true, attack_ms: [2, 6], character: ['Warm'] });
    const nested = normaliseBrief({ type: 'pitched-one-shot', description: 'bell', musical: { root_note: 'D#4', duration_seconds: 2, attack_ms: [2, 6] }, constraints: { dry: true, isolated: true }, character: ['Warm'] });
    expect(flat).toEqual(nested);
    expect(flat.musical.root).toBe(63);
    expect(flat.musical.attack_ms).toEqual([2, 6]);
    expect(flat.constraints).toEqual({ isolated: true, dry: true });
    expect(flat.character).toEqual(['warm']);
    const p = promptOf(flat);
    expect(p.prompt).toContain('pitched at D♯4');
    expect(p.prompt).toContain('dry, close, no reverb');
    expect(p.negative).toContain('room reverb');
  });

  it('parses note names (C4 = 60)', () => {
    expect(parseNote('D#4')).toBe(63);
    expect(parseNote('D♯4')).toBe(63);
    expect(parseNote('Eb3')).toBe(51);
    expect(parseNote('E♭3')).toBe(51);
    expect(parseNote('c-1')).toBe(0);
    expect(parseNote('G9')).toBe(127);
    expect(parseNote('G#9')).toBeNull();
    expect(parseNote('H4')).toBeNull();
    expect(parseNote('D#')).toBeNull();
    expect(normaliseBrief({ type: 'pitched-one-shot', description: 'x', root_note: 63 }).musical.root_note).toMatch(/^D#4$|^D♯4$|^Eb4$/);
  });

  it('gives clear errors', () => {
    const bad = (v: unknown, re: RegExp) => { expect(() => normaliseBrief(v)).toThrow(BriefError); expect(() => normaliseBrief(v)).toThrow(re); };
    bad({ type: 'pitched-one-shot', description: 'bell' }, /needs root_note/);
    bad({ description: 'x', attack_ms: [50, 10] }, /min 50 is above max 10/);
    bad({ description: 'x', attack_ms: [1, 2, 3] }, /\[min, max\]/);
    bad({ description: 'x', duration_seconds: 0.001 }, /duration_seconds must be a number/);
    bad({ description: 'x', candidates: 99 }, /candidates/);
    bad({ description: 'x', root_note: 'X9' }, /not a note/);
    bad({ description: 'x', loudness: 3, colour: 'red' }, /unknown fields loudness, colour/);
    bad({ description: 'x', constraints: { reverb: true } }, /unknown constraint reverb/);
    bad({ description: 'x', dry: 'yes' }, /dry must be true or false/);
    bad({ description: '' }, /description must be a non-empty string/);
    bad({ type: 'boom', description: 'x' }, /type must be one of/);
    bad({ type: 'loop', description: 'x' }, /a loop needs/);
    bad({ description: 'x', output: { sample_rate: 44100 } }, /48000/);
    bad('a string', /must be an object/);
    // Fields the caller handles itself are allowed.
    expect(() => normaliseBrief({ description: 'x', action: 'commission' }, ['action'])).not.toThrow();
  });

  it('caps a multisample at what a keymap holds', () => {
    const roots = Array.from({ length: 32 }, (_, i) => 30 + i);
    expect(() => normaliseBrief({ type: 'multisample', description: 'x', root_notes: roots, velocity_layers: [0.3, 0.6, 0.9], round_robins: 2 })).toThrow(new RegExp(`at most ${MAX_FAMILY}`));
    const ok = normaliseBrief({ type: 'multisample', description: 'x', root_notes: ['C3', 'C4', 'C3'], velocity_layers: [0.9, 0.4] });
    expect(ok.multisample!.roots).toEqual([48, 60]);
    expect(ok.multisample!.velocity_layers).toEqual([0.4, 0.9]);
    expect(soundsIn(ok)).toBe(4);
    expect(ok.candidates).toBe(1);
    expect(() => normaliseBrief({ description: 'x', root_notes: ['C3'] })).toThrow(/for type "multisample"/);
  });
});

describe('capabilities and feasibility', () => {
  const brief = normaliseBrief({ type: 'pitched-one-shot', description: 'bell', root_note: 'D#4', seed: 7 });

  it('procedural pitch is guaranteed', async () => {
    const caps = await new ProceduralProvider().capabilities();
    const f = feasibility(brief, caps);
    expect(f.ok).toBe(true);
    expect(f.items.find((i) => i.feature === 'pitch')!.outcome).toBe('guaranteed');
    expect(f.items.find((i) => i.feature === 'seed')!.outcome).toBe('guaranteed');
    expect(f.items.find((i) => i.feature === 'duration')!.outcome).toBe('guaranteed');
  });

  it('ElevenLabs pitch is corrected after, seed unsupported', async () => {
    const caps = await new ElevenLabsProvider({ key: async () => 'k', fetch: async () => { throw new Error('no network in tests'); } }).capabilities();
    expect(caps.execution).toBe('remote');
    const f = feasibility(brief, caps);
    expect(f.items.find((i) => i.feature === 'pitch')!.outcome).toBe('corrected-after');
    expect(f.items.find((i) => i.feature === 'seed')!.outcome).toBe('unsupported');
  });

  it('blocks what cannot be sent', async () => {
    const caps: SoundCapabilities = { ...(await new ProceduralProvider().capabilities()), max_duration_seconds: 5, types: ['one-shot', 'percussion'], max_candidates: 2 };
    const long = feasibility(normaliseBrief({ description: 'x', duration_seconds: 12 }), caps);
    expect(long.ok).toBe(false);
    expect(long.blockers.join()).toMatch(/12\.0 s is longer than this provider makes \(5 s\)/);
    const type = feasibility(normaliseBrief({ type: 'texture', description: 'x' }), caps);
    expect(type.ok).toBe(false);
    expect(type.blockers.join()).toMatch(/texture is not something this provider makes/);
    const many = feasibility(normaliseBrief({ description: 'x', candidates: 4 }), caps);
    expect(many.blockers.join()).toMatch(/4 candidates/);
    const ms = feasibility(normaliseBrief({ type: 'multisample', description: 'x', root_notes: ['C3'] }), { ...caps, types: ['multisample'], features: { ...caps.features, multisample: 'prompt' } });
    expect(ms.blockers.join()).toMatch(/multisample: native/);
  });

  it('parseCapabilities survives hostile JSON', () => {
    for (const v of [null, undefined, 42, 'x', [], { features: 'all' }]) {
      const c = parseCapabilities(v);
      expect(Object.values(c.features).every((s) => s === 'none')).toBe(true);
      expect(c.cost).toBe('unknown');
      expect(c.execution).toBe('remote');
    }
    // Parsed from text as a server would send it, so __proto__ is a plain key, not a prototype.
    const c = parseCapabilities(JSON.parse(JSON.stringify({
      features: { pitch: 'native', seed: 'yes', duration: { $gt: 1 }, evil: 'native' },
      max_duration_seconds: 1e9, min_duration_seconds: -5, max_candidates: Infinity,
      formats: ['wav', 1, { x: 1 }, 'a'.repeat(500)], execution: 'LOCAL', cost: 'free-ish',
      licence: { license: 'x'.repeat(500), commercial_use: true, attribution_required: 'no', basis: 7 },
      types: 'everything',
    }).replace('"evil"', '"__proto__":{"text_to_audio":"native"},"evil"')));
    expect(c.features.pitch).toBe('native');
    expect(c.features.seed).toBe('none');
    expect(c.features.duration).toBe('none');
    expect(c.features.text_to_audio).toBe('none');
    expect('evil' in c.features).toBe(false);
    expect(c.max_duration_seconds).toBe(600);
    expect(c.min_duration_seconds).toBe(0);
    expect(c.max_candidates).toBe(1);
    expect(c.formats).toEqual(['wav', 'a'.repeat(40)]);
    expect(c.execution).toBe('remote');
    expect(c.cost).toBe('unknown');
    expect(c.licence.license.length).toBe(80);
    expect(c.licence.commercial_use).toBe('unknown');
    expect(c.licence.attribution_required).toBe('no');
    expect(c.licence.basis).toBe('the server did not say');
    expect(c.types).not.toContain('loop');
    expect(c.types).toContain('one-shot');
  });
});

describe('procedural provider', () => {
  const pitched = normaliseBrief({ type: 'pitched-one-shot', description: 'soft felt mallet on a ceramic bowl', root_note: 'D#4', duration_seconds: 1.2, candidates: 2 });

  it('is deterministic for a seed and differs for another', () => {
    const a = synthesise(req(pitched, 99)), b = synthesise(req(pitched, 99)), c = synthesise(req(pitched, 100));
    expect(a.length).toBe(2);
    expect(a[0]!.chs[0]).toEqual(b[0]!.chs[0]);
    expect(a[1]!.chs[0]).toEqual(b[1]!.chs[0]);
    expect(a[0]!.chs[0]).not.toEqual(c[0]!.chs[0]);
    expect(a[0]!.chs[0]).not.toEqual(a[1]!.chs[0]);
  });

  it('a pitched one-shot at D#4 measures D#4 within ±10 cents', () => {
    for (const seed of [1, 2, 3]) {
      const m = makeOne(req(pitched, seed), 0);
      const t = characterise(interleave(m.chs), RATE);
      expect(t.root).toBe(63);
      expect(Math.abs(t.cents!)).toBeLessThanOrEqual(10);
    }
  });

  it('honours duration exactly, mono and stereo', () => {
    const mono = makeOne(req(pitched), 0);
    expect(mono.chs.length).toBe(1);
    expect(mono.chs[0]!.length).toBe(Math.round(1.2 * RATE));
    const st = normaliseBrief({ type: 'sustained', description: 'warm pad', root_note: 'A3', duration_seconds: 0.75, output: { channels: 2 } });
    const s = makeOne(req(st), 0);
    expect(s.chs.length).toBe(2);
    expect(s.chs[0]!.length).toBe(36000);
    expect(s.chs[1]!.length).toBe(36000);
    expect(s.chs[0]).not.toEqual(s.chs[1]);
    for (const ch of s.chs) expect(ch.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
  });

  it('runs a job end to end and returns decodable WAVs', async () => {
    const p = new ProceduralProvider(async () => {});
    const r = req(pitched, 5);
    const job = await p.submit(r);
    let st = await p.status(job.id);
    for (let i = 0; i < 50 && st.state === 'generating'; i++) { await new Promise((res) => setTimeout(res, 0)); st = await p.status(job.id); }
    expect(st).toMatchObject({ state: 'completed', completed: 2, requested: 2 });
    const out = await p.results(job.id);
    expect(out.map((o) => o.index)).toEqual([0, 1]);
    const pcm = await decodeDelivered(out[0]!.bytes, out[0]!.format);
    expect(pcm.length).toBe(Math.round(1.2 * RATE) * 2);
    expect(out[0]!.seed).toBe(5);
  });

  it('makes a multisample family with zones', () => {
    const ms = normaliseBrief({ type: 'multisample', description: 'wood marimba', root_notes: ['C3', 'G3'], velocity_layers: [0.4, 0.9], duration_seconds: 0.3 });
    const out = synthesise(req(ms, 3, soundsIn(ms)));
    expect(out.length).toBe(4);
    expect(out.map((o) => o.zone)).toEqual([{ root: 48, velocity: 0.4, rr: 0 }, { root: 48, velocity: 0.9, rr: 0 }, { root: 55, velocity: 0.4, rr: 0 }, { root: 55, velocity: 0.9, rr: 0 }]);
  });
});

describe('codec', () => {
  it('parses 16-bit, 24-bit and float WAV', () => {
    for (const [format, bits] of [[1, 16], [1, 24], [3, 32], [3, 64]] as const) {
      const p = parseWav(wav({ format, bits, channels: 2, rate: RATE, frames: 480, sample: (i, c) => (c ? -0.25 : sine(1000, RATE)(i)) }));
      expect(p.rate).toBe(RATE);
      expect(p.channels.length).toBe(2);
      expect(p.channels[0]!.length).toBe(480);
      expect(p.channels[0]![12]).toBeCloseTo(sine(1000, RATE)(12), 3);
      expect(p.channels[1]![100]).toBeCloseTo(-0.25, 3);
    }
    const ext = parseWav(wav({ format: 1, bits: 16, channels: 1, rate: 44100, frames: 100, sample: () => 0.5, extensible: true }));
    expect(ext.channels[0]![0]).toBeCloseTo(0.5, 3);
  });

  it('round-trips wavBytes and turns mono into stereo', async () => {
    const mono = new Float32Array(1000).map((_, i) => sine(440, RATE)(i));
    const pcm = await decodeDelivered(wavBytes([mono], RATE), 'wav');
    expect(pcm.length).toBe(2000);
    for (const i of [0, 17, 999]) { expect(pcm[i * 2]).toBeCloseTo(mono[i]!, 6); expect(pcm[i * 2 + 1]).toBeCloseTo(mono[i]!, 6); }
  });

  it('resamples 44.1 kHz to 48 kHz with the right length and keeps a tone', () => {
    const x = new Float32Array(44100).map((_, i) => sine(1000, 44100)(i));
    const y = resample(x, 44100, 48000);
    expect(y.length).toBe(48000);
    for (const i of [1000, 20000, 40000]) expect(y[i]).toBeCloseTo(sine(1000, 48000)(i), 2);
    expect(toStudio([x], 44100).length).toBe(96000);
  });

  it('rejects malformed, truncated and unsupported files', async () => {
    const good = wav({ format: 1, bits: 16, channels: 1, rate: RATE, frames: 480, sample: sine(500, RATE) });
    expect(() => parseWav(good.subarray(0, 20))).toThrow(/too short/);
    const noRiff = good.slice(); noRiff[0] = 0x58;
    expect(() => parseWav(noRiff)).toThrow(/no RIFF\/WAVE header/);
    // Header and fmt only: data chunk cut away.
    expect(() => parseWav(good.slice(0, 44 + 1))).toThrow(DecodeError);
    expect(() => parseWav(wav({ format: 2, bits: 16, channels: 1, rate: RATE, frames: 10, sample: () => 0 }))).toThrow(/encoding 2 is not supported/);
    expect(() => parseWav(wav({ format: 1, bits: 12, channels: 1, rate: RATE, frames: 10, sample: () => 0 }))).toThrow(/12-bit/);
    expect(() => parseWav(wav({ format: 1, bits: 16, channels: 9, rate: RATE, frames: 10, sample: () => 0 }))).toThrow(/9 channels/);
    expect(() => parseWav(wav({ format: 1, bits: 16, channels: 1, rate: 1000, frames: 10, sample: () => 0 }))).toThrow(/out of range/);
    await expect(decodeDelivered(new Uint8Array([1, 2, 3, 4]), 'midi')).rejects.toThrow(/not supported/);
    await expect(decodeDelivered(new Uint8Array(100), 'mp3')).rejects.toThrow(/browser's decoder/);
    await expect(decodeDelivered(new Uint8Array(100), 'mp3', async () => { throw new Error('bad mp3'); })).rejects.toThrow(DecodeError);
  });

  it('rejects silent and NaN audio', async () => {
    await expect(decodeDelivered(wavBytes([new Float32Array(4800)], RATE), 'wav')).rejects.toThrow(/silent/);
    const nan = new Float32Array(4800).fill(0.1); nan[100] = NaN;
    await expect(decodeDelivered(wavBytes([nan], RATE), 'wav')).rejects.toThrow(/NaN/);
    const inf = new Float32Array(4800).fill(0.1); inf[3] = Infinity;
    await expect(decodeDelivered(wavBytes([inf], RATE), 'wav')).rejects.toThrow(/NaN or infinity/);
    expect(checkPcm(new Float32Array(10))).toMatch(/shorter than 2 ms/);
    expect(checkPcm(new Float32Array(9600).fill(0.2))).toBeNull();
  });
});
