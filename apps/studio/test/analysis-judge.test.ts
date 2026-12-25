import { describe, expect, it } from 'vitest';
import { normalizeBrief, type Brief } from '@wubl/engine';
import { assessmentOut } from '../src/analysis/render-readings.ts';
import type { Loudness, Spectrum, Stereo } from '../src/analysis/audio.ts';
import { assess, durationReliability, groupShare, intentOf, profileForGenres, readingLines, targetsFrom } from '../src/analysis/judge.ts';

const L = (o: Partial<Loudness> = {}): Loudness => ({
  integrated_lufs: -10, short_term_max_lufs: -9, momentary_max_lufs: -8, range_lu: 6, true_peak_dbtp: -1.5, sample_peak_dbfs: -1.6, rms_dbfs: -12, crest_db: 10, ...o,
});
const ST = (o: Partial<Stereo> = {}): Stereo => ({ correlation: 0.6, width: 0.3, mono_loss_db: -0.8, balance_db: 0, ...o });
const SP = (bands: Record<string, number>, tilt: number): Spectrum => ({ bands, centroid_hz: 900, rolloff_hz: 4000, tilt_db_per_oct: tilt });
/** About the old "typical mix" shares. */
const BALANCED = SP({ sub: -9.2, bass: -4.2, low_mid: -8.5, mid: -6.6, high_mid: -11.5, presence: -14.6, air: -14.6 }, -4.5);
/** A deliberately dark, sub-heavy mix: what used to read as "muffled", "dull" and "no air" all at once. */
const DARK_SUB = SP({ sub: -2.5, bass: -4.5, low_mid: -13, mid: -15, high_mid: -24, presence: -30, air: -32 }, -9.5);
const brief = (b: object): Brief => normalizeBrief(b)!;
const texts = (a: ReturnType<typeof assess>) => a.readings.map((r) => r.text).join('\n');

describe('minimum durations', () => {
  it('a measure below its minimum is reported, not read', () => {
    expect(durationReliability('lra', 8)).toBe(0);
    expect(durationReliability('lra', 30)).toBe(0.5);
    expect(durationReliability('lra', 90)).toBe(1);
    const a = assess({ loudness: L({ range_lu: 1.4 }), spectrum: BALANCED, seconds: 1.5 });
    const lra = a.measured.find((m) => m.id === 'lra')!;
    expect(lra.value).toBe(1.4);
    expect(lra.reliability).toBe(0);
    expect(lra.caveat).toBe('loudness range needs 30 s or more of music that changes; this is 1.5 s');
    expect(a.measured.find((m) => m.id === 'tilt')!.reliability).toBe(0);
    expect(a.readings.some((r) => r.about.includes('tilt') || r.about.includes('lra'))).toBe(false);
  });
});

describe('a repeating four-bar groove (the 1.4 LU report)', () => {
  const groove = { loudness: L({ range_lu: 1.4, crest_db: 9 }), stereo: ST(), spectrum: BALANCED, seconds: 8, bars: 4, perBarLufs: [-10.2, -10, -10.1, -10] };

  it('never calls a low loudness range over a loop "compressed"', () => {
    for (const loop of [true, false]) {
      const a = assess({ ...groove, loop });
      expect(texts(a)).not.toMatch(/compress/i);
      expect(a.readings.some((r) => r.about.includes('lra'))).toBe(false);
      const lra = a.measured.find((m) => m.id === 'lra')!;
      expect(lra.reliability).toBeLessThanOrEqual(0.2);
      expect(lra.caveat).toMatch(/repeats/);
      expect(a.context.repeating).toBe(true);
    }
  });

  it('even a long loop never reads its loudness range', () => {
    const a = assess({ ...groove, seconds: 120, bars: 60, loop: true });
    expect(a.measured.find((m) => m.id === 'lra')!.reliability).toBeLessThanOrEqual(0.2);
    expect(a.readings.some((r) => r.about.includes('lra'))).toBe(false);
  });

  it('over a long changing passage, low range alone is "little change"; with low crest too it may be compression', () => {
    const long = { stereo: ST(), spectrum: BALANCED, seconds: 120, bars: 60 };
    const alone = assess({ ...long, loudness: L({ range_lu: 1.4, crest_db: 10 }) });
    const r = alone.readings.find((x) => x.about.includes('lra'))!;
    expect(r.text).toMatch(/^little change in loudness across the passage \(1\.4 LU\): the arrangement stays at one level; on its own this says nothing about compression/);
    expect(r.stance).toBe('outside');
    const both = assess({ ...long, loudness: L({ range_lu: 1.4, crest_db: 4.5 }) });
    expect(texts(both)).toMatch(/consistent with heavy compression or limiting, or with an arrangement that stays at one level/);
  });

  it('a brief that asks for a steady, hypnotic groove makes low range intended', () => {
    const a = assess({ loudness: L({ range_lu: 1.4 }), seconds: 120, bars: 60, brief: brief({ mood: ['hypnotic'] }) });
    expect(a.readings.find((x) => x.about.includes('lra'))?.stance).toBe('intended');
  });
});

describe('a deliberately dark, sub-heavy production', () => {
  it('without a brief: one reading per cause, never "muffled", "dull" or "no air"', () => {
    const a = assess({ loudness: L(), stereo: ST(), spectrum: DARK_SUB, seconds: 30, bars: 16 });
    expect(texts(a)).not.toMatch(/muffled|dull|no air|thin|hollow|scooped/);
    expect(a.context.against.kind).toBe('general');
    const tilt = a.readings.find((r) => r.about.includes('tilt'))!;
    expect(tilt.stance).toBe('outside');
    expect(tilt.text).toMatch(/^darker than usual: spectral tilt −9\.5 dB\/oct/);
    // The low-end share explains the rest: no separate readings for the starved upper bands.
    expect(a.readings.some((r) => r.about.includes('high') || r.about.includes('mid') || r.about.includes('low_mid'))).toBe(false);
    // General profile, no genre: confidence capped well below certainty.
    expect(tilt.confidence).toBeLessThanOrEqual(0.5);
  });

  it('with a dark dubstep brief, the darkness and the sub read as intended', () => {
    const a = assess({ loudness: L({ integrated_lufs: -7, crest_db: 8 }), stereo: ST(), spectrum: DARK_SUB, seconds: 30, bars: 16, brief: brief({ genre: ['dubstep'], mood: ['dark', 'heavy'] }) });
    expect(a.context.against).toMatchObject({ kind: 'profile', name: 'bass music (dubstep, dnb, grime)' });
    expect(texts(a)).not.toMatch(/muffled/);
    expect(a.readings.filter((r) => r.stance === 'outside')).toEqual([]);
    const tilt = a.readings.find((r) => r.about.includes('tilt'))!;
    expect(tilt.stance).toBe('intended');
    expect(tilt.text).toMatch(/consistent with the brief's "dark"$/);
    expect(tilt.confidence).toBeLessThanOrEqual(0.7);
  });

  it('reports both sides when warmth is wanted but murkiness is a concern', () => {
    const b = brief({ mood: ['warm'], constraints: ['avoid murky'] });
    const a = assess({ spectrum: DARK_SUB, seconds: 30, brief: b });
    const tilt = a.readings.find((r) => r.about.includes('tilt'))!;
    expect(tilt).toMatchObject({ stance: 'outside', basis: 'brief: dark, within limits' });
    expect(assessmentOut(a)).toMatchObject({ brief_intent: { wants: ['dark'], avoids: ['dark'] } });
    expect(tilt.text).toMatch(/asks for it .*"warm".*warns against too much .*"murky".*your call/);
  });

  it('when the brief warns against darkness, the reading says so', () => {
    const a = assess({ spectrum: DARK_SUB, seconds: 30, brief: brief({ genre: ['pop'], constraints: ['Not too dark'] }) });
    const tilt = a.readings.find((r) => r.about.includes('tilt'))!;
    expect(tilt.stance).toBe('warned');
    expect(tilt.text).toMatch(/warns against this \("dark"\)/);
  });
});

describe('midrange balance without an overall tilt', () => {
  it.each([
    { low_mid: -3.5, mid: -15, lowReading: 'muddy or boxy', midReading: 'scooped' },
    { low_mid: -17, mid: -3.4, lowReading: 'thin', midReading: 'forward' },
  ])('reads the two regions independently at $low_mid and $mid dB', ({ low_mid, mid, lowReading, midReading }) => {
    const spectrum = SP({ sub: -11, bass: -6, low_mid, mid, high_mid: -10, presence: -13, air: -14 }, -4.5);
    const { readings } = assess({ spectrum, seconds: 30 });
    expect(readings.find((r) => r.about.includes('low_mid'))?.text).toContain(lowReading);
    expect(readings.find((r) => r.about.includes('mid'))?.text).toContain(midReading);
  });
});

describe('delivery checks for a retained render', () => {
  it('reports an overall bright tilt once and skips incidental overlap', () => {
    const spectrum = SP({ sub: -17, bass: -13, low_mid: -14, mid: -3, high_mid: -7, presence: -10, air: -10 }, -1);
    const masking = [{ a: 'lead', b: 'pad', band: 'mid', severity: 0.2, segments: [0] }];
    const a = assess({ spectrum, masking, seconds: 30 });
    expect(a.readings.find(r => r.about.includes('tilt'))?.text).toContain('brighter than usual');
    expect(a.readings.find(r => r.about.includes('low'))?.text).toContain('less than usual');
    expect(a.readings.some(r => r.about.includes('mid') || r.about.includes('masking'))).toBe(false);
  });

  it('counts a borderline premaster reading without presenting it as advice', () => {
    const a = assess({ loudness: L({ integrated_lufs: -18.1 }), seconds: 90 });
    expect(a.readings).toContainEqual(expect.objectContaining({ about: ['lufs'], stance: 'outside' }));
    expect(assessmentOut(a)).toMatchObject({ unsure: 1, readings: [] });
  });

  it('respects a custom headroom ceiling and still flags phase risk when width is wanted', () => {
    const loudness = L({ true_peak_dbtp: -1.5 });
    const stereo = ST({ correlation: -0.2, width: 1.5, mono_loss_db: -4 });
    const spec = brief({ mood: ['wide'], targets: { true_peak: { max: -2 } } });
    const a = assess({ loudness, stereo, seconds: 30, brief: spec });
    expect(a.readings.find(r => r.about.includes('true_peak'))).toMatchObject({ stance: 'technical', confidence: 0.9 });
    expect(a.readings.find(r => r.about.includes('correlation'))?.text).toContain('costs mono playback');
    const without = assess({ loudness, stereo, seconds: 30 });
    expect(without.readings.some(r => r.about.includes('true_peak'))).toBe(false);
    expect(without.readings.find(r => r.about.includes('correlation'))?.text).toMatch(/check it in mono$/);
    const nearLimit = assess({ loudness: L({ true_peak_dbtp: -0.5 }), seconds: 30 });
    expect(nearLimit.readings.find(r => r.about.includes('true_peak'))).toMatchObject({
      basis: 'technical (common delivery limit)', confidence: 0.6,
    });
  });
});

describe('reference targets', () => {
  it('the musician\'s own ranges replace the profile and win over brief words', () => {
    const own = assess({ spectrum: DARK_SUB, seconds: 30, brief: brief({ mood: ['dark'], targets: { tilt: { min: -12, max: -8 }, low: { max: 0 } } }) });
    expect(own.context.against.kind).toBe('targets');
    expect(own.readings.some((r) => r.about.includes('tilt'))).toBe(false);
    const strict = assess({ spectrum: DARK_SUB, seconds: 30, brief: brief({ mood: ['dark'], targets: { tilt: { min: -6 } } }) });
    const r = strict.readings.find((x) => x.about.includes('tilt'))!;
    expect(r.stance).toBe('outside');
    expect(r.basis).toBe('your targets');
    const viaProfile = assess({ spectrum: DARK_SUB, seconds: 30 }).readings.find((x) => x.about.includes('tilt'))!;
    expect(r.confidence).toBeGreaterThan(viaProfile.confidence);
  });

  it('targets measured on a reference make the reference itself read as on target', () => {
    const m = { loudness: L({ integrated_lufs: -8, crest_db: 7, range_lu: 4 }), stereo: ST({ width: 0.5 }), spectrum: DARK_SUB };
    const targets = targetsFrom('ref.wav', m);
    expect(targets.from).toBe('ref.wav');
    expect(targets.tilt).toEqual({ min: -10.5, max: -8.5 });
    const a = assess({ ...m, seconds: 60, bars: 32, brief: brief({ targets }) });
    expect(a.context.against.name).toBe('your targets (from ref.wav)');
    expect(a.readings.filter((r) => r.stance === 'outside' || r.stance === 'warned')).toEqual([]);
  });

  it('a profile can be picked explicitly, and survives normalisation', () => {
    const b = brief({ genre: ['house'], targets: { profile: 'ambient', junk: 1, lufs: { min: -8, max: -12 } } });
    expect(b.targets).toEqual({ profile: 'ambient', lufs: { min: -12, max: -8 } });
    expect(assess({ loudness: L(), seconds: 30, brief: { genre: ['house'], targets: { profile: 'ambient' } } }).context.against).toMatchObject({ kind: 'profile', name: 'ambient / cinematic / drone', from: 'brief.targets.profile' });
  });
});

describe('profiles and intent', () => {
  it('genres pick profiles by their longest alias', () => {
    expect(profileForGenres(['deep house', 'UK garage'])?.profile.id).toBe('house');
    expect(profileForGenres(['Drum & Bass'])?.profile.id).toBe('bass');
    expect(profileForGenres(['lo-fi hip hop'])?.profile.id).toBe('lofi');
    expect(profileForGenres(['polka'])).toBeNull();
  });

  it('reads wants and avoids from every part of the brief, with negation', () => {
    const i = intentOf(brief({ mood: ['intimate', 'warm'], production: { low_end: 'warm and controlled, sub heavy', top: 'dusty' }, constraints: ['Avoid overly bright leads'], text: 'Wide but never harsh. Not too compressed.' }));
    // "warm" under low_end is about the low end, not the top: only the mood's "warm" and the top's "dusty" count as dark.
    expect([...i.wants.dark!].sort()).toEqual(['dusty', 'warm']);
    expect(i.wants.heavy_low).toEqual(['sub heavy']);
    expect(i.avoids.bright).toEqual(['bright']);
    expect(i.wants.wide).toEqual(['wide']);
    expect(i.avoids.dense).toEqual(['compressed']);
    expect(intentOf(undefined)).toEqual({ wants: {}, avoids: {} });
  });
});

describe('what is judged at all', () => {
  it('a stem or a reference gets measurements and technical facts, never mix-balance readings', () => {
    for (const of of ['stem', 'reference'] as const) {
      const a = assess({ loudness: L({ true_peak_dbtp: 0.4, crest_db: 3 }), spectrum: DARK_SUB, seconds: 30, of });
      expect(a.readings.map((r) => r.stance)).toEqual(['technical']);
      expect(a.measured.find((m) => m.id === 'tilt')!.value).toBe(-9.5);
    }
  });

  it('technical facts hold whatever the brief says', () => {
    const a = assess({ loudness: L({ true_peak_dbtp: 0.8 }), stereo: ST({ correlation: -0.9, mono_loss_db: -14 }), seconds: 8, brief: brief({ mood: ['wide', 'loud', 'crushed'] }) });
    const tech = a.readings.filter((r) => r.stance === 'technical');
    expect(tech.map((r) => r.text)).toEqual([
      'true peak +0.8 dBTP: it clips, and will clip again after lossy encoding',
      'it cancels in mono (−14.0 dB): on a mono speaker or club system much of it disappears',
    ]);
    expect(tech.every((r) => r.confidence >= 0.85)).toBe(true);
    expect(a.readings[0]!.stance).toBe('technical');
  });

  it('a balanced mix over enough time says little, and readingLines carries confidence and stance', () => {
    const a = assess({ loudness: L({ integrated_lufs: -15 }), stereo: ST(), spectrum: BALANCED, seconds: 60, bars: 32 });
    expect(a.readings).toEqual([]);
    const b = assess({ loudness: L({ integrated_lufs: -5 }), seconds: 60 });
    expect(readingLines(b)[0]).toMatch(/^\[0\.\d\d outside\] louder than usual at −5\.0 LUFS/);
  });

  it('a quiet, open mix against a profile of finished masters says it may just be unmastered, and trusts that less', () => {
    const a = assess({ loudness: L({ integrated_lufs: -20, crest_db: 13 }), seconds: 60, brief: brief({ genre: ['techno'] }) });
    const q = a.readings.find((r) => r.about.includes('lufs') && r.stance === 'outside')!;
    expect(q.text).toMatch(/quieter than usual at −20\.0 LUFS, as a mix before mastering often is \(profiles describe finished masters\) \(usual: -12 to -6\)/);
    const own = assess({ loudness: L({ integrated_lufs: -20 }), seconds: 60, brief: brief({ targets: { lufs: { min: -14, max: -10 } } }) }).readings.find((r) => r.about.includes('lufs') && r.stance === 'outside')!;
    expect(own.text).not.toMatch(/mastering/);
    expect(q.confidence).toBeLessThan(own.confidence);
  });

  it('band groups sum the linear shares', () => {
    expect(groupShare(BALANCED, 'low')).toBeCloseTo(-3, 0);
    expect(groupShare(SP({ sub: null as never, bass: null as never }, 0), 'low')).toBeNull();
  });
});
