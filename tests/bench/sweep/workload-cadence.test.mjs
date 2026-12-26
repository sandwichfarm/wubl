import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editorCadence, editorSummary } from './workload-cadence.mjs';

async function run(seconds, roundTrip) {
  let now = 120;
  const cadence = editorCadence(seconds,() => now);
  const events = [];
  for (;;) {
    const next = await cadence.take(ms => { now += ms; });
    if (!next) break;
    const roundTripMs = roundTrip(events.length);
    events.push({...next,actualView:next.mode === 'MIX' ? 'mix' : 'timeline',visible:true,
      js:events.length === 0 ? 9 : 8, afterFrameMs:18, roundTripMs});
    now += roundTripMs;
  }
  return {events,elapsed:cadence.elapsed(),missed:cadence.missed(),summary:editorSummary(events,cadence.planned)};
}

test('all 1200 settled and 96 immediate requests keep their original wall-clock targets', async () => {
  for (const duration of [300,24]) {
    const {events,elapsed,missed,summary} = await run(duration, i => 25 + i%13);
    assert.deepEqual(summary,{complete:true,planned:duration*4,observed:duration*4,missed:0,jsBudgetMs:8,jsOverBudget:1});
    assert.equal(elapsed,duration*1000);
    assert.equal(missed,0);
    assert.ok(events.every((e,i) => e.startedMs === i*250 && e.latenessMs === 0));
  }
});

test('a late automation callback records missed slots and never repeats the active editor', async () => {
  const {events,summary,missed} = await run(1, i => i === 0 ? 606 : 25);
  assert.deepEqual(events.map(e=>e.startedMs),[0,606,750]);
  assert.deepEqual(events.map(e=>e.slot),[0,2,3]);
  assert.deepEqual(events.map(e=>e.mode),['MIX','ARRANGE','MIX']);
  assert.deepEqual(events.map(e=>e.latenessMs),[0,106,0]);
  assert.equal(missed,1);
  assert.equal(summary.complete,false);
  const blocked = await run(1,()=>1300);
  assert.equal(blocked.missed,3);
  assert.equal(blocked.elapsed,1300);
});

test('a stale view, wrong order or impossible timing cannot count as a successful edit', async () => {
  const {events} = await run(1,()=>30);
  for (const change of [{slot:4},{actualView:'timeline'},{visible:false},{mode:'ARRANGE'},{js:NaN},
    {afterFrameMs:1},{intendedMs:250},{startedMs:251},{latenessMs:11},{roundTripMs:-1}]) {
    assert.equal(editorSummary([{...events[0],...change},...events.slice(1)],4).complete,false);
  }
  assert.equal(editorSummary([],0).complete,false);
});
