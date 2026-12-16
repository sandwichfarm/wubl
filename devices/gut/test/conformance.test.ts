import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { checkHello } from '@wubl/device';
import { DeviceSession } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';
import { withDefaults } from './util.ts';

const BASS = 33; // A1: the budget chord runs from here up two octaves.
const GUITAR = 40; // E2

describe('gut: conformance and budget', () => {
  // The budget chord is eight notes at once: a four-string bass plays four and reports the rest (played
  // as written on extra strings), a guitar six plus two; STRINGS FREE gives every note its own string.
  const cases: [string, Record<string, number>, number][] = [
    ['old upright (default)', {}, BASS],
    ['studio finger, two pickups', { model: MODELS.findIndex((m) => m.title === 'STUDIO FINGER') }, BASS],
    ['steel folk, strummed', { model: MODELS.findIndex((m) => m.title === 'STEEL FOLK'), strum: 40 }, GUITAR],
    ['cedar nylon, unconstrained, render quality', { model: MODELS.findIndex((m) => m.title === 'CEDAR NYLON'), strings: 1, quality: 2 }, GUITAR],
    ['fretless, unconstrained, sketch', { model: MODELS.findIndex((m) => m.title === 'FRETLESS OAK'), strings: 1, quality: 0 }, BASS],
  ];
  for (const [name, set, note] of cases) {
    it(`passes (${name})`, () => {
      const r = checkDevice(withDefaults(set), { note });
      console.log(`gut ${name} ${r.msPerBlock.toFixed(3)} ms/block`);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    });
  }
  it('declares what it plays (protocol 0.6 hello.performance) and sends reports', () => {
    const s = new DeviceSession(definition);
    const hello = s.replies.find((m) => m.type === 'hello') as Record<string, unknown> | undefined;
    expect(hello?.reports).toBe(true);
    expect(typeof checkHello(hello)).toBe('object'); // a string would be the reason it is malformed
    const perf = hello!.performance as { models: Record<string, { polyphony: { physical: number } }> };
    expect(perf.models.STUDIO!.polyphony.physical).toBe(4);
    expect(perf.models.FOLK!.polyphony.physical).toBe(6);
    // Five notes on four strings at frame 960: the report arrives before that block, stamped with the note's frame.
    s.block(512); const n0 = s.replies.length;
    s.block(1024, [28, 33, 38, 43, 45].map((note) => ({ t: 960, kind: 'on' as const, note, vel: 0.6 })));
    const rep = s.replies.slice(n0).find((m) => m.type === 'report') as { entries: { kind: string; frame?: number }[] } | undefined;
    expect(rep?.entries.some((e) => e.kind === 'infeasible' && e.frame === 960)).toBe(true);
  });
  it('declares its pages over real params, with short labels', () => {
    const ids = new Set(definition.params.map((p) => p.id));
    for (const pg of definition.pages) { expect(pg.params.length).toBeLessThanOrEqual(4); for (const id of pg.params) expect(ids.has(id)).toBe(true); }
    for (const p of definition.params) { expect(p.name).toBe(p.name.toUpperCase()); expect(p.name.length).toBeLessThanOrEqual(8); }
    for (const f of definition.noteFx ?? []) expect(f.name.length).toBeLessThanOrEqual(3);
    expect(definition.pages[0]!.params).toEqual(['warmth', 'touch', 'life', 'body']);
    expect(definition.pages.find((p) => p.name === 'RECORD')!.params).toEqual(['distance', 'position', 'width', 'air']);
    expect(definition.pages.find((p) => p.name === 'ADVANCED')!.params).toEqual(['model', 'identity', 'age', 'quality']);
  });
});
