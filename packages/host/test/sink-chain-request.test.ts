import { expect, it } from 'vitest';
import { openMixerRoute, resolveStages, validChainRequest } from '../src/sink-chain-request.ts';

const instrument = {handle:'source',events:[]};
const insert = {handle:'insert',events:[]};
const resolve = (channel: string) => ({channel});

it('snapshots only the validated slot settings for an insert', () => {
  const slot = {ms:'side' as const,mix:.5,unrelated:() => { throw new Error('not a slot setting'); }};
  const stages = resolveStages([instrument, {...insert,slot}], resolve);
  slot.mix = 0;
  expect(stages).toEqual([
    {channel:'source',events:[]},
    {channel:'insert',events:[],slot:{ms:'side',mix:.5}},
  ]);
});

it('keeps full-wet stereo inserts on the unshaped path and rejects shaping on the first stage', () => {
  expect(resolveStages([instrument, {...insert,slot:{mix:1}}], resolve))
    .toEqual(resolveStages([instrument,insert], resolve));
  expect(resolveStages([instrument, {...insert,slot:{}}], resolve))
    .toEqual(resolveStages([instrument,insert], resolve));
  expect(resolveStages([{...instrument,slot:{ms:'mid'}}, insert], resolve)).toBeNull();
  expect(resolveStages([{...instrument,slot:{}}, insert], resolve)).toBeNull();
});

it.each([
  {slot:null}, {slot:true}, {slot:[]}, {slot:{ms:'stereo'}}, {slot:{mix:'0.5'}},
  {slot:{mix:NaN}}, {slot:{mix:Infinity}}, {slot:{mix:-.1}}, {slot:{mix:1.1}},
])(
  'rejects malformed or out-of-range slot settings (%#)',
  ({slot}) => {
    const request = {...insert};
    Reflect.set(request, 'slot', slot);
    expect(resolveStages([instrument,request], resolve)).toBeNull();
  },
);

it('routes a partial wet/dry insert without requiring a mid or side selection', () => {
  expect(resolveStages([instrument, {...insert,slot:{mix:.25}}], resolve)?.[1]?.slot)
    .toStrictEqual({ mix:.25 });
});

it('opens a mixer lease only for direct output and never dispatches an invalid generation', () => {
  const normal = { track:0, t0:0, frames:512, bpm:120, playing:true, direct:false };
  const direct = {...normal, direct:true};
  expect(openMixerRoute(normal, () => { throw Error('unexpected lease'); })).toBe(normal);
  expect(openMixerRoute(direct, () => undefined)).toEqual(normal);
  expect(openMixerRoute(direct, () => 7)).toEqual({...direct, token:7});
  for (const token of [-1, 0, 0.1, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    expect(openMixerRoute(direct, () => token)).toBeNull();
  }
});

it('rejects a stale or repeated flow and intervals outside the engine and FLOW clock limits', () => {
  expect(resolveStages([instrument, insert], () => null)).toBeNull();
  expect(resolveStages([instrument, insert], () => ({ channel:'same' }))).toBeNull();
  const block = { track:0, t0:0, frames:8192, bpm:120, playing:true, direct:false };
  expect(validChainRequest([instrument], block)).toBe(true);
  for (const frames of [0, 1.5, 8193]) expect(validChainRequest([instrument], {...block,frames})).toBe(false);
  const last = Number.MAX_SAFE_INTEGER - block.frames;
  expect(validChainRequest([instrument], {...block,t0:last})).toBe(true);
  for (const t0 of [-1, 0.1, last + 1]) expect(validChainRequest([instrument], {...block,t0})).toBe(false);
});
