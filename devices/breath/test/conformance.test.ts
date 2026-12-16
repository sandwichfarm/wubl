import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { checkHello } from '@wubl/device';
import { DeviceSession } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';
import { model, withDefaults } from './util.ts';

describe('breath: conformance and budget', () => {
  // The budget chord is eight notes at once. A woodwind plays one line: FREE plays the other seven on
  // extra players (and reports them infeasible), so this measures eight full voices.
  const cases: [string, Record<string, number>, number][] = [
    ['clarinet (default)', {}, 55],
    ['concert flute', { model: model('CONCERT FLUTE') }, 62],
    ['oboe, render quality', { model: model('OBOE'), quality: 2 }, 60],
    ['bass clarinet, sketch', { model: model('BASS CLARINET'), quality: 0 }, 40],
    ['bassoon', { model: model('BASSOON') }, 40],
  ];
  for (const [name, set, note] of cases) {
    it(`passes (${name})`, () => {
      const r = checkDevice(withDefaults(set), { note });
      console.log(`breath ${name} ${r.msPerBlock.toFixed(3)} ms/block`);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    });
  }
  it('declares what it plays (protocol 0.5 hello.performance) and sends reports', () => {
    const s = new DeviceSession(definition);
    const hello = s.replies.find((m) => m.type === 'hello') as Record<string, unknown> | undefined;
    expect(hello?.reports).toBe(true);
    expect(typeof checkHello(hello)).toBe('object'); // a string would be the reason it is malformed
    const perf = hello!.performance as { models: Record<string, { polyphony: { physical: number }; range: { lowest: number } }>; articulationFx: string };
    expect(Object.keys(perf.models)).toHaveLength(MODELS.length);
    expect(perf.models.CLARINET!.polyphony.physical).toBe(1);
    expect(perf.models['BASS CL']!.range.lowest).toBe(34);
    expect(perf.articulationFx).toBe('art');
    // Two notes at once at frame 960: one player plays one line, so the second is reported before that block.
    s.block(512); const n0 = s.replies.length;
    s.block(1024, [60, 64].map((note) => ({ t: 960, kind: 'on' as const, note, vel: 0.6 })));
    const rep = s.replies.slice(n0).find((m) => m.type === 'report') as { entries: { kind: string; frame?: number }[] } | undefined;
    expect(rep?.entries.some((e) => e.kind === 'infeasible' && e.frame === 960)).toBe(true);
  });
  it('declares its pages over real params, with short labels', () => {
    const ids = new Set(definition.params.map((p) => p.id));
    for (const pg of definition.pages) { expect(pg.params.length).toBeLessThanOrEqual(4); for (const id of pg.params) expect(ids.has(id)).toBe(true); }
    for (const p of definition.params) { expect(p.name).toBe(p.name.toUpperCase()); expect(p.name.length).toBeLessThanOrEqual(8); }
    for (const f of definition.noteFx ?? []) expect(f.name.length).toBeLessThanOrEqual(3);
    for (const m of MODELS) expect(m.name.length).toBeLessThanOrEqual(8);
    expect(definition.pages[0]!.params).toEqual(['warmth', 'touch', 'life', 'body']);
    expect(definition.pages.find((p) => p.name === 'RECORD')!.params).toEqual(['distance', 'position', 'width', 'air']);
    expect(definition.pages.find((p) => p.name === 'ADVANCED')!.params).toEqual(['model', 'identity', 'age', 'quality']);
    const names = definition.pages.map((p) => p.name);
    expect(names.indexOf('RECORD')).toBeGreaterThan(names.length - 4);
  });
});
