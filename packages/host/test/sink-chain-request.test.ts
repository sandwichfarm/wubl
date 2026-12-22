import { expect, it } from 'vitest';
import { resolveStages } from '../src/sink-chain-request.ts';

const instrument = {handle:'source',events:[]};
const insert = {handle:'insert',events:[]};
const resolve = (channel: string) => ({channel,sink:0});

it('snapshots only the validated slot settings for an insert', () => {
  const slot = {ms:'side' as const,mix:.5,unrelated:() => { throw new Error('not a slot setting'); }};
  const stages = resolveStages([instrument, {...insert,slot}], resolve);
  slot.mix = 0;
  expect(stages).toEqual([
    {sink:0,channel:'source',events:[]},
    {sink:0,channel:'insert',events:[],slot:{ms:'side',mix:.5}},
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
    .toEqual({ mix:.25, ms:undefined });
});
