import assert from 'node:assert/strict';
import test from 'node:test';
import { markLanes, markerProof } from './capacity-markers.mjs';
import { graphFixture } from './capacity-fixtures.mjs';

function replay(notes, variation) {
  return graphFixture({ arm:'F', count:96, target:'browser' }, { mutate({config,sink}) {
    config.fixture = 'markers';
    const c = sink.columns, activity = [];
    c.signal.fill(0);
    for (let lane=0; lane<48; lane++) {
      const i = variation === 'swap' && lane < 2 ? 1-lane : lane;
      if (variation === 'missing' && lane === 47) continue;
      const frame = notes[i].tick*25 + (variation === 'uniform-delay' ? 2 : 0), q = Math.floor(frame/128), bit = frame%128;
      c.signal[q*3+(lane>>>5)] |= 1 << (lane&31);
      const words = [0,0,0,0];
      if (variation !== 'empty') words[bit>>>5] = 1 << (bit&31);
      if (bit !== 0) activity.push(q,lane,...words);
    }
    c.activity = Uint32Array.from(activity);
  } });
}

test('independent markers detect lane swaps, absent output and malformed activity without relying on distinct pitches', () => {
  const notes = [];
  globalThis.window = { __wubl:{
    project:{ tracks:Array(48) }, setClipNotes:(lane,n,make) => { assert.equal(n,1); notes[lane]=make()[0]; },
  } };
  try { markLanes(); }
  finally { delete globalThis.window; }
  const clean = markerProof(replay(notes,'full'));
  assert.equal(clean.passed,true);
  assert.equal(clean.shift,0);
  assert.equal(markerProof(replay(notes,'uniform-delay')).passed,false);
  assert.equal(clean.lanes.length,48);
  assert.equal(markerProof(replay(notes,'swap')).passed,false);
  assert.equal(markerProof(replay(notes,'missing')).passed,false);
  assert.throws(() => markerProof(replay(notes,'empty')),/Empty active/);
});
