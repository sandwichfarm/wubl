import assert from 'node:assert/strict';
import { expandColumns } from './capacity-columns.mjs';
import { bit } from './capacity-windows.mjs';

// Untimed conformance only. Exercise the exact reference devices and route,
// changing only the first note of each source. At 120 bpm, 960 ticks per beat
// and 48 kHz one tick is 25 frames. Even lanes with the same pitch get distinct
// markers that cross 128-frame mixer and 512-frame guest boundaries.
export function markLanes() {
  const song = window.__wubl;
  for (let lane=0; lane<song.project.tracks.length; lane++) {
    song.setClipNotes(lane,1, () => [{ tick:8+12*lane, pitch:48+lane%5, dur:2400, vel:.75 }]);
  }
}

function firstBit(c, q, lane) {
  for (let i=0; i<c.activity.length; i+=6) {
    if (c.activity[i] !== q || c.activity[i+1] !== lane) continue;
    for (let word=0; word<4; word++) {
      const bits = c.activity[i+2+word];
      if (bits) return word*32 + 31 - Math.clz32(bits & -bits);
    }
    throw Error('Empty active lane bitset');
  }
  return 0;
}

function firstActive(c, lane) {
  const end = Math.min(750,c.generation.length);
  for (let q=0; q<end; q++) {
    if (bit(c.signal,q,lane) && bit(c.direct,q,lane)) return q*128+firstBit(c,q,lane);
  }
  return -1;
}

export function markerProof(record) {
  const { config, graph, sink } = record;
  assert.equal(config.fixture,'markers');
  assert.equal(sink.lanes.length*2,config.count);
  const c = expandColumns(sink.columns);
  const lanes = sink.lanes.map((lane,index) => {
    assert.equal(lane,index);
    const expected = (8+12*lane)*25;
    const actual = firstActive(c,lane);
    const source = graph.roster[2*index], effect = graph.roster[2*index+1];
    const routed = source.id === 'ref-acid-'+index && effect.id === 'ref-fx-'+index &&
      source.lane === lane && effect.lane === lane;
    return { lane, expected, actual, shift:actual-expected, routed };
  });
  const distinct = new Set(lanes.map(lane=>lane.actual)).size === lanes.length;
  const shift = lanes[0].shift;
  const passed = distinct && shift === 0 &&
    lanes.every(lane=>lane.routed && lane.shift===shift);
  return { distinct, passed, shift, lanes };
}
