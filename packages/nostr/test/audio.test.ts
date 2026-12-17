import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { describe, expect, it } from 'vitest';
import { file, fileTags, jsonFile } from '../src/files.ts';
import { measuredFacets, payload, traitDistance, type Clip, type Traits, type TraitsInput } from '../src/formats.ts';
import { item, type ItemInput } from '../src/items.ts';
import { parseEvent } from '../src/parse.ts';
import { hash } from '../src/wire.ts';

const signingKey = generateSecretKey(), author = getPublicKey(signingKey);
const pcm = hash('decoded sample');
const sample = file('encoded sample', { path: 'loop.flac', m: 'audio/flac', role: 'sample', pcm });
const base = { d: 'loop', title: 'Loop' };
const note = { tick: 0, dur: 960, pitch: 36, vel: 1, fx: [{ id: 'slide', value: 0.3 }, { id: 'p:cutoff', value: 2200 }] };
const audio = { sample: 'sha256:' + pcm, start: 0, frames: 48000, gain: 0, bpm: 120 };
const clip = { id: 'local-id', name: 'Loop', lengthTicks: 3840, notes: [note], audio } as const;
const input = { ...base, type: 'clip', subtype: 'audio', clip, files: [sample] } satisfies ItemInput;
const wire: Clip = { format: 'wubl.clip/1', ppq: 960, name: clip.name, lengthTicks: 3840, notes: [note], audio };
const signed = (value: ItemInput) => finalizeEvent(item(author, value), signingKey);
const roundTrip = (value: ItemInput) => {
  const { data } = parseEvent(signed(value));
  if (data.family !== 'item') throw Error('Expected item');
  return data;
};

describe('engine clip compatibility', () => {
  it('omits project-local IDs and retains the prefixed sample ID, note effects and parameter locks', () => {
    const parsed = roundTrip(input);
    expect(parsed.clip).toEqual(wire);
    expect(parsed.files[0]?.pcm).toBe(pcm);
    expect(clip.id).toBe('local-id');
    const plain = { ...wire, audio: { sample: pcm } };
    expect(roundTrip({ ...input, clip: plain }).clip).toEqual(plain);
    // The sample's encoded hash and its decoded PCM identity are different.
    expect(() => signed({ ...input, clip: { ...clip, audio: { ...audio, sample: 'sha256:' + sample.x } } })).toThrow(/Missing clip/);
    expect(() => signed({ ...input, files: [{ ...sample, role: 'preview' }] })).toThrow(/Missing clip/);
  });

  it('preserves warp and slice metadata, allows notes spanning the loop end and keeps device data opaque', () => {
    const details = { ...audio, start: 200, slices: [0, 100, 47999], reverse: true, warp: true,
      stretched: { sample: 'sha256:' + hash('rendered'), bpm: 125 } };
    const richer = { ...clip, audio: details, notes: [{ ...note, tick: 3700 }] };
    expect(roundTrip({ ...input, clip: richer }).clip).toEqual({ ...wire, audio: details, notes: richer.notes });
    const drums = { id: 'c2', name: 'Hits', lengthTicks: 960, notes: [note], torus: { mode: 'free', events: [] } };
    expect(roundTrip({ ...base, type: 'clip', subtype: 'drums', clip: drums }).clip).toEqual({
      format: 'wubl.clip/1', ppq: 960, name: 'Hits', lengthTicks: 960, notes: [note], torus: drums.torus,
    });
  });

  it('checks audio bounds and ordered slices even for individually hash-verified files', () => {
    for (const patch of [
      { sample: pcm.toUpperCase() }, { sample: 'sha256:sha256:' + pcm }, { sample: 5 }, { sample: 'sha512:' + pcm },
      { start: -1 }, { start: 0.1 }, { start: null }, { frames: 0 }, { frames: -1 }, { frames: 2.5 },
      { frames: 28_800_001 }, { start: 1, frames: 28_800_000 }, { gain: -71 }, { gain: 25 }, { gain: '0' },
      { reverse: 1 }, { warp: 'true' }, { bpm: 19 }, { bpm: 1000 }, { bpm: null },
      { slices: [100] }, { slices: [] }, { slices: [0, 0] }, { slices: [0, 10, 5] }, { slices: [0, -1] },
      { slices: [0, 0.5] }, { slices: [0, 48000] }, { slices: Array.from({ length: 65 }, (_, i) => i) },
      { stretched: null }, { stretched: { sample: 'bad', bpm: 120 } }, { stretched: { sample: pcm, bpm: 0 } },
    ]) expect(() => payload(jsonFile('clip', { ...wire, audio: { ...audio, ...patch } }))).toThrow(/clip/);
    const max = { ...audio, frames: 28_800_000, gain: -70, slices: Array.from({ length: 64 }, (_, i) => i) };
    expect(payload(jsonFile('clip', { ...wire, audio: max }))).toMatchObject({ audio: max });
  });

  it('rejects malformed effect values, out-of-range note starts and unsigned format assumptions', () => {
    for (const patch of [
      { tick: 3840 }, { dur: 0 }, { vel: 1.1 }, { fx: [null] }, { fx: [{ id: 'p:', value: 1 }] },
      { fx: [{ id: '', value: 1 }] }, { fx: [{ id: 'ratchet', value: '4' }] }, { fx: [{ value: 0 }] },
    ]) expect(() => payload(jsonFile('clip', { ...wire, notes: [{ ...note, ...patch }] }))).toThrow(/clip/);
    // Receiving an engine object from a relay does not grant permission to infer a wire schema.
    const event = item(author, input);
    event.tags = event.tags.filter(t => !['file', 'inline', 'x'].includes(t[0]!))
      .concat(fileTags([sample, jsonFile('clip', clip)]));
    expect(() => parseEvent(finalizeEvent(event, signingKey))).toThrow(/clip/);
  });
});

// Captured with studio characterise() on one second of stereo 440 Hz, amplitude 0.6 at 48 kHz.
const tone = {
  version: 2, seconds: 1, sound_ms: 1000, lead_silence_ms: 0, tail_silence_ms: 0, peak_dbfs: -4.4, lufs: -5.1,
  attack_ms: 0, peak_ms: 5, decay_ms: 990, transient: 0.6, centroid_hz: 440, brightness: 0.29, noisiness: 0,
  noise_floor: 0, bands: { sub: -120, bass: -114.5, low_mid: 0, mid: -89.4, high_mid: -120, presence: -120, air: -120 },
  width: 0, fundamental_hz: 440, root: 69, root_note: 'A4', cents: 0, pitch_confidence: 1, pitch_source: 'yin',
  key: null, key_confidence: null, bpm: null, bpm_confidence: null, onsets: 0, tonal: 1, kind: 'one-shot',
  category: 'keys', category_confidence: 0.4, character: ['dark', 'tonal', 'mono', 'clean'],
  vector: [0.575, 0.29, 0, 0.6, 0, 0.639, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0],
} as const satisfies TraitsInput;
const sampleInput = { ...base, type: 'sample', subtype: 'one-shot', traits: tone, files: [sample] } satisfies ItemInput;

describe('versioned sample analysis', () => {
  it('preserves full analyser measurements and agrees with studio vector distance', () => {
    const result = roundTrip(sampleInput);
    expect(result.traits).toEqual({ ...tone, format: 'wubl.traits/2' });
    expect(result.facets).toEqual(expect.arrayContaining(['pitch:69', 'width:mono', 'attack:medium']));
    expect(result.facets.some(f => f.startsWith('cat:'))).toBe(false);
    const silence = { ...tone, vector: [0.288, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
    expect(traitDistance(result.traits!, silence)).toBeCloseTo(2.0003284230345777, 12);
    expect(traitDistance(tone, { ...tone, version: 3 })).toBeUndefined();
    expect(() => signed({ ...sampleInput, traits: { ...tone, version: 1 } })).toThrow(/traits/);
    expect(() => payload(jsonFile('traits', tone))).toThrow(/format/);
  });

  it('accepts stereo side-to-mid ratios above one and optional measurements without inventing facets', () => {
    const wide = { ...tone, width: 99, root: null, root_note: null, pitch_source: null, key: 'F# minor', key_confidence: 0.61 };
    const result = roundTrip({ ...sampleInput, traits: wide });
    expect(result.facets).toEqual(expect.arrayContaining(['width:wide', 'key:f#m']));
    expect(result.facets).not.toContain('pitch:69');
    expect(measuredFacets({ ...tone, width: null })).not.toContain('width:mono');
    expect(measuredFacets({ ...wide, key: 'indeterminate' }).some(f => f.startsWith('key:'))).toBe(false);
    const future = { ...tone, vector: [...tone.vector, 0.5] };
    expect(traitDistance(future, future)).toBe(0);
  });

  it('validates known numeric and structured fields before using a signed measurement for ranking', () => {
    const valid: Traits = { ...tone, format: 'wubl.traits/2' };
    for (const patch of [
      { version: 1 }, { width: -1 }, { width: 100 }, { pitch_confidence: 2 }, { tonal: -1 }, { onsets: 0.3 },
      { seconds: '1' }, { cents: 80 }, { attack_ms: -1 }, { root: 128 }, { bpm: 0 }, { vector: [0, 2] }, { vector: {} },
      { attack_ms: null }, { tonal: null }, { key_confidence: -1 }, { fundamental_hz: -80 },
      { bands: { sub: '0' } }, { lufs: 'large' }, { category: {} }, { kind: 'other' }, { pitch_source: 'guess' },
      { character: [0] }, { root_note: [] },
    ]) expect(() => payload(jsonFile('traits', { ...valid, ...patch }))).toThrow();
    const mixed = item(author, sampleInput);
    mixed.tags.push(['traits', '3']);
    expect(() => parseEvent(finalizeEvent(mixed, signingKey))).toThrow(/one traits/);
  });
});
