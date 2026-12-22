import { describe, expect, it } from 'vitest';
import { characterise } from '../src/analysis/sample.ts';
import { durationOf, normaliseBrief, promptOf, soundsIn } from '../src/sound/brief.ts';
import { decodeDelivered, parseWav, toStudio, wavBytes } from '../src/sound/codec.ts';
import { makeOne, ProceduralProvider } from '../src/sound/procedural.ts';
import type { SoundRequest } from '../src/sound/provider.ts';
import { measureExtra, validate } from '../src/sound/validate.ts';

function request(fields: Record<string, unknown>): SoundRequest {
  const brief = normaliseBrief(fields);
  return {
    brief, ...promptOf(brief), count: soundsIn(brief), duration_seconds: durationOf(brief),
    seed: 78213, idempotency_key: 'offline-commission',
  };
}

function energy(x: Float32Array, start: number, end: number) {
  return x.subarray(start, end).reduce((sum, v) => sum + v * v, 0);
}

const family = request({
  type: 'multisample', description: 'soft piano', duration_seconds: 0.15,
  root_notes: ['C3', 'G3'], round_robins: 2, velocity_layers: [0.35, 0.85],
});

describe('procedural timbre and timing', () => {
  it('rejects a scalar character instead of silently turning letters into timbre words', () => {
    expect(() => normaliseBrief({ description: 'pad', character: 'warm' })).toThrow(/list of words/);
  });

  it('places energy at opposite ends of rising and falling transitions', () => {
    const sweep = (description: string) => {
      const r = request({ type: 'transition', description, duration_seconds: 0.4 });
      const [x] = makeOne(r, 0).chs;
      return energy(x!, 0, 4800) / energy(x!, -4800, x!.length);
    };
    expect(sweep('a rising whoosh')).toBeLessThan(0.1);
    expect(sweep('a descending whoosh')).toBeGreaterThan(10);
  });

  it('sustains the stereo texture while a foley hit decays', () => {
    const sound = (type: 'texture' | 'foley') => makeOne(request({
      type, description: 'rustling leaves', duration_seconds: 0.4, output: { channels: 2 },
    }), 0).chs;
    const [left, right] = sound('texture');
    const [hit] = sound('foley');
    const mid = energy(left!, 8400, 10800);
    expect(mid).toBeGreaterThan(energy(left!, 0, 1200) + energy(left!, -1200, left!.length));
    expect(right!.some((x, i) => x !== left![i])).toBe(true);
    expect(energy(hit!, 0, 2400)).toBeGreaterThan(100 * energy(hit!, 8400, 10800));
  });

  it('lands a strong hit on each beat and normalises both channels of a one-bar loop', () => {
    const r = request({ type: 'loop', description: 'wood block', bpm: 120, bars: 1, output: { channels: 2 } });
    const loop = makeOne(r, 0).chs;
    expect(loop).toHaveLength(2);
    for (const x of loop) {
      expect(x).toHaveLength(96000);
      expect(x.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0)).toBeCloseTo(0.8, 6);
      for (const beat of [0, 24000, 48000, 72000]) expect(energy(x, beat, beat + 2400)).toBeGreaterThan(1);
    }
  });

  it('limits kit hits to 1.2 seconds and gives the kick a longer tail than the closed hat', () => {
    const r = request({ type: 'drum-kit', description: 'studio kit', duration_seconds: 2, candidates: 3 });
    const kick = makeOne(r, 0).chs[0]!;
    const hat = makeOne(r, 2).chs[0]!;
    expect(kick).toHaveLength(57600);
    expect(hat).toHaveLength(57600);
    expect(energy(kick, 7200, 14400)).toBeGreaterThan(energy(hat, 7200, 14400) * 10);
  });

  it('flags repeated strikes in a single-hit request and proposes a fade for an audible tail', () => {
    const x = Float32Array.from({ length: 46080 }, (_, i) => {
      const gate = i % 9600 < 4800 ? 0.5 : 0.04;
      return gate * Math.sin(i * Math.PI / 24);
    });
    const pcm = toStudio([x], 48000);
    const brief = normaliseBrief({ type: 'percussion', description: 'single bell', isolated: true, duration_seconds: 0.15 });
    const report = validate(brief, characterise(pcm), measureExtra(pcm));
    expect(report.issues).toEqual(expect.arrayContaining(['too_long', 'multiple_onsets']));
    expect(report.checks.isolated).toMatchObject({ verdict: 'uncertain', hard: false });
    expect(report.suggested).toContainEqual(expect.objectContaining({ ops: { length_seconds: 0.15, fade_out_ms: 37.5 } }));
  });
});

describe('procedural jobs', () => {
  it('delivers both round robins for every root and velocity and releases the job on read', async () => {
    const p = new ProceduralProvider(() => Promise.resolve());
    const { id } = await p.submit(family);
    expect(await p.status(id)).toMatchObject({ state: 'completed', completed: 8, requested: 8, progress: 1 });
    const results = await p.results(id);
    for (const root of [48, 55]) for (const velocity of [0.35, 0.85]) {
      const pair = results.filter(x => x.zone?.root === root && x.zone.velocity === velocity);
      expect(pair.map(x => x.zone!.rr)).toEqual([0, 1]);
      expect(pair[0]!.bytes.some((v, i) => v !== pair[1]!.bytes[i])).toBe(true);
    }
    await expect(p.results(id)).rejects.toThrow(/unknown job/);
  });

  it('cancels a family before synthesis resumes, leaving no partial zones', async () => {
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const p = new ProceduralProvider(() => gate);
    const { id } = await p.submit(family);
    expect((await p.status(id)).state).toBe('generating');
    await p.cancel(id);
    resume();
    await gate;
    expect(await p.status(id)).toMatchObject({ state: 'cancelled', completed: 0 });
    expect(await p.results(id)).toEqual([]);
  });

  it('preserves completed sounds and reports the cause if the host fails between candidates', async () => {
    let made = 0;
    const p = new ProceduralProvider(async () => { if (made++ > 0) throw new Error('host stopped'); });
    const { id } = await p.submit(request({ description: 'chime', duration_seconds: 0.1, candidates: 2 }));
    expect(await p.status(id)).toMatchObject({ state: 'failed', completed: 1, progress: 0.5, error: 'host stopped' });
    expect(await p.results(id)).toHaveLength(1);
  });
});

describe('uncompressed provider deliveries', () => {
  it('decodes signed 32-bit integer WAV at full scale without interpreting the data as floats', () => {
    const bytes = wavBytes([new Float32Array(2)], 48000);
    const d = new DataView(bytes.buffer);
    d.setUint16(20, 1, true);
    d.setInt32(44, -2147483648, true);
    d.setInt32(48, 1073741824, true);
    expect(parseWav(bytes).channels[0]).toEqual(Float32Array.of(-1, 0.5));
  });

  it('reads stereo signed PCM inside a larger packet and ignores an incomplete frame', async () => {
    const packet = new Uint8Array(4 * 128 + 8);
    const d = new DataView(packet.buffer, 5);
    for (let i = 0; i < 128; i++) {
      d.setInt16(i * 4, -32768, true);
      d.setInt16(i * 4 + 2, 16384, true);
    }
    const pcm = await decodeDelivered(packet.subarray(5), 'PCM_S16_48000_2');
    expect(pcm).toHaveLength(256);
    expect(pcm.every((x, i) => x === (i % 2 ? 0.5 : -1))).toBe(true);
  });

  it('duplicates raw mono floats and rejects a delivery without even one full frame', async () => {
    const bytes = new Uint8Array(Float32Array.from({ length: 128 }, (_, i) => i / 128).buffer);
    const pcm = await decodeDelivered(bytes, 'pcm_f32_48000');
    expect(pcm).toHaveLength(256);
    expect(pcm.every((x, i) => x === (i >> 1) / 128)).toBe(true);
    await expect(decodeDelivered(bytes.subarray(0, 3), 'pcm_f32_48000')).rejects.toThrow(/no audio/);
  });
});
