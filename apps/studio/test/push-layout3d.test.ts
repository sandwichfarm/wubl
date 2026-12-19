import { describe, expect, it } from 'vitest';
import { BODY, layout3d } from '../src/push/layout3d.ts';
import { decodePush, pushNames, type PushModel } from '../src/push/protocol.ts';

describe.each(Object.keys(pushNames) as PushModel[])('3D layout of %s', model => {
  const { controls, screen } = layout3d(model);
  const name = (c: { kind: string; id: number }) => c.kind + ' ' + c.id;

  it('gives every control its own address, and one this model sends', () => {
    expect(new Set(controls.map(name)).size).toBe(controls.length);
    expect(controls.filter(c => c.kind === 'pad')).toHaveLength(64);
    for (const c of controls) {
      const bytes = c.kind === 'pad' ? [0x90, c.id, 100] : c.kind === 'strip' ? [0xe0, 0, 64] : c.kind === 'knob' ? [0xb0, c.id, 1] : [0xb0, c.id, 127];
      const type = c.kind === 'light' ? 'button' : c.kind === 'knob' ? 'encoder' : c.kind;
      expect(decodePush(bytes, model)?.type, name(c)).toBe(type);
      if (c.press !== undefined) expect(decodePush([0xb0, c.press, 127], model)?.type).toBe('button');
    }
  });

  it('fits the body without overlaps', () => {
    const all = [...controls.map(c => ({ ...c, name: name(c) })), { ...screen, name: 'screen' }];
    for (const [i, a] of all.entries()) {
      expect(Math.abs(a.x) + a.w / 2, a.name).toBeLessThan(BODY.w / 2);
      expect(Math.abs(a.z) + a.d / 2, a.name).toBeLessThan(BODY.d / 2);
      for (const b of all.slice(i + 1)) {
        const apart = Math.abs(a.x - b.x) >= (a.w + b.w) / 2 - 1e-6 || Math.abs(a.z - b.z) >= (a.d + b.d) / 2 - 1e-6;
        expect(apart, `${a.name} and ${b.name}`).toBe(true);
      }
    }
  });
});
