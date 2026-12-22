import { expect, it, vi } from 'vitest';
import { emptyProject } from '@wubl/engine';
import { sameProjectData } from '../src/agent/project-equality.ts';
import { removeChange } from '../src/agent/proposals.ts';

it('matches ordered JSON equality at the root and inside objects and arrays', () => {
  const values: unknown[] = [
    null, undefined, -0, 0, 1, NaN, Infinity, -Infinity, true, false, '0', '\ud800',
    Symbol('missing'), () => 1, { z: 1, a: 2 }, { a: 2, z: 1 }, { z: 1, a: 2, b: undefined },
    {}, Object.create(null), Object.assign(Object.create(null), { z: 1, a: 2 }),
    [1], [1, null], [1, undefined], Array(2), [1, NaN], [1, Symbol('ignored')],
    new Date(0), '1970-01-01T00:00:00.000Z', new Map(), new Float32Array([0, NaN]),
    { 0: 0, 1: null }, Object(1), { toJSON: (key: string) => key }, 'a', '',
    { toJSON: (key: string) => key === 'a' ? undefined : null },
    Object.assign(() => 123, { toJSON: (key: string) => key || null }),
  ];
  const contexts = [(v: unknown) => v, (v: unknown) => ({ a: v }), (v: unknown) => [v]];
  for (const wrap of contexts) {
    for (const a of values.map(wrap)) for (const b of values.map(wrap)) {
      expect(sameProjectData(a, b)).toBe(a === b || JSON.stringify(a) === JSON.stringify(b));
    }
  }
  expect(() => sameProjectData({ a: 1n }, { a: 2n })).toThrow(TypeError);
});

it('does not serialize or replace untouched module state when removing an interleaved rename', () => {
  const p = emptyProject();
  const state = { toJSON: vi.fn(() => 'opaque sample bank') };
  const instrument = { id: 'guest', kind: 'test', params: {}, state };
  const before = { ...p, tracks: [{ ...p.tracks[0]!, instrument }] };
  const after = { ...before, name: 'discard' };
  const now = { ...after, bpm: 142 };
  const restored = removeChange(now, { before, after });
  expect(restored.name).toBe(before.name);
  expect(restored.bpm).toBe(142);
  expect(restored.tracks).toBe(before.tracks);
  expect(state.toJSON).not.toHaveBeenCalled();
});

it('accepts deeply nested opaque state when native project JSON can represent it', () => {
  function nested(leaf: number) {
    let v: unknown = leaf;
    for (let i = 0; i < 5_000; i++) v = { value: v };
    return v;
  }
  const a = nested(7), b = nested(7), c = nested(8);
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  expect(sameProjectData(a, b)).toBe(true);
  expect(sameProjectData(a, c)).toBe(false);
});
