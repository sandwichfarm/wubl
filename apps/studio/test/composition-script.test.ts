import { describe, expect, it } from 'vitest';
import { compileCompositionScript } from '../src/agent/tools-composition-script.ts';

describe('composition scripts', () => {
  it('builds clips, arranges them and generates an automation lane', () => {
    const program = [
      { each: 'track', in: [1, 2], do: [
        { tool: 'write_clip', input: {
          track: { $var: 'track' }, slot: 1, bars: 2,
          notes: { $map: { var: 'step', in: { $range: [0, 4] }, value: {
            start: { $calc: ['*', { $var: 'step' }, 2] }, length: 1, pitch: { $calc: ['+', 47, { $var: 'track' }] },
          } } },
        } },
        { tool: 'timeline', input: { action: 'place_clip', track: { $var: 'track' }, slot: 1, bar: 3 } },
      ] },
      { tool: 'automation', input: { action: 'set_points', track: 1, chain: 'mix', param: 'pan',
        points: { $map: { var: 'point', in: [{ bar: 3, value: -0.5 }, { bar: 5, value: 0.5 }], value: { $var: 'point' } } },
      } },
    ];
    const operations = compileCompositionScript(program);
    expect(operations.map((op) => op.tool)).toEqual(['write_clip', 'timeline', 'write_clip', 'timeline', 'automation']);
    expect(operations[0]!.input.notes).toEqual([0, 2, 4, 6].map((start) => ({ start, length: 1, pitch: 48 })));
    expect(operations[3]!.input).toEqual({ action: 'place_clip', track: 2, slot: 1, bar: 3 });
    expect(operations[4]!.input.points).toEqual([{ bar: 3, value: -0.5 }, { bar: 5, value: 0.5 }]);
  });

  it('refuses side effects, inherited variable keys, and unbounded expansion', () => {
    expect(() => compileCompositionScript([{ tool: 'create_module', input: {} }])).toThrow('outside the composition sandbox');
    expect(() => compileCompositionScript([{ tool: 'timeline', input: { action: '$1.action' } }])).toThrow('action must be one of');
    expect(() => compileCompositionScript([{ each: 'a', in: [{}], do: [{ tool: 'read_clip', input: { track: { $var: 'a.constructor' } } }] }])).toThrow('has no field');
    expect(() => compileCompositionScript([{ each: 'a', in: { $range: [0, 201] }, do: [{ tool: 'get_timeline' }] }])).toThrow('at most 200');
    expect(() => compileCompositionScript([{ each: 'a', in: { $range: [0, 2, 0] }, do: [] }])).toThrow('cannot be zero');
  });
});
