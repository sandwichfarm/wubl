import { expect, it } from 'vitest';
import { SinkEvents } from '../src/sink-events.ts';
import { workerEnvelope } from '../src/device-payload.ts';

it.each([8, 65480])('charges recovered releases to the same worker envelope as %i new bytes', length => {
  const ledger = new SinkEvents();
  ledger.sent(0, [{ kind:'off', t:0, note:60 }]);
  expect(ledger.disconnect()).toBe(true);
  const interval = { t0:1024, frames:512 };
  const request = { type:'render', ...interval, bpm:120, playing:true,
    events:[{ kind:'data' as const, t:1024, data:new Uint8Array(length) }] };
  expect(() => workerEnvelope(request, true, false, interval)).not.toThrow();
  const events = ledger.next(interval.t0, request.events);
  const send = () => workerEnvelope({ ...request, events }, true, false, interval);
  if (length === 8) expect(send().payload).toMatchObject({ events });
  else expect(send).toThrow();
});

it('keeps already sounding keys and reconciles only unresolved transitions', () => {
  const ledger = new SinkEvents();
  ledger.sent(0,[{kind:'on', t:0, note:64, vel:1}]);
  ledger.settled(0);
  ledger.sent(512,[{kind:'off', t:516, note:65}, {kind:'fx', t:570, note:67, id:'slide', value:.5},
    {kind:'on', t:570, note:67, vel:.2}, {kind:'param', t:600, id:'cutoff', value:300}]);
  ledger.sent(1024,[{kind:'param', t:1500, id:'cutoff', value:450}]);
  expect(ledger.disconnect()).toBe(true);
  ledger.settled(512);
  const event = {kind:'off', t:1712, note:67} as const;
  expect(ledger.next(1536,[event])).toEqual([
    {kind:'param', t:1536, id:'cutoff', value:450}, {kind:'off', t:1536, note:65},
    {kind:'off', t:1536, note:67}, {kind:'fx', t:1536, note:67, id:'slide', value:.5},
    {kind:'on', t:1536, note:67, vel:.2}, event,
  ]);
  expect(ledger.reconciled).toBe(5);
  expect(ledger.next(2048,[])).toEqual([]);
});

it('does not reissue one-shot commands or replay a note released in the same gap', () => {
  const ledger = new SinkEvents();
  ledger.sent(512,[{kind:'off', t:512, note:58}]);
  ledger.sent(0,[{kind:'on', t:300, note:58, vel:.5}, {kind:'data', t:301, data:{action:'record'}}]);
  expect(ledger.disconnect()).toBe(true);
  expect(ledger.next(1024,[])).toEqual([{kind:'off',t:1024,note:58}]);
});

it('lets panic supersede unresolved keys and carries any following attack', () => {
  const ledger = new SinkEvents();
  ledger.sent(0,[{kind:'on', t:0, note:60, vel:.7}]);
  ledger.sent(512,[{kind:'panic', t:512}, {kind:'on', t:515, note:72, vel:1}]);
  ledger.disconnect();
  expect(ledger.next(1024,[])).toEqual([
    {kind:'panic',t:1024}, {kind:'off',t:1024,note:72}, {kind:'on',t:1024,note:72,vel:1},
  ]);
});

it('retains no empty blocks and refuses unbounded recovery', () => {
  const ledger = new SinkEvents();
  for(let i=0;i<1000;i++) ledger.sent(i,[]);
  expect(ledger.disconnect()).toBe(true);
  const full = new SinkEvents();
  for(let i=0;i<33;i++) full.sent(i,[{kind:'off', t:i, note:60}]);
  expect(full.disconnect()).toBe(false);
});

it('restores retriggered keys in final attack order and preserves ignored attacks', () => {
  for (const kind of ['keys','poly']) {
    const ledger = new SinkEvents();
    ledger.sent(0,[{kind:'on', t:0, note:60, vel:.1}, {kind:'on', t:5, note:61, vel:1},
      {kind:'off', t:10, note:60}, {kind:'on', t:20, note:60, vel:.8},
      {kind:'on', t:25, note:61, vel:0}, {kind:'on', t:26, note:62, vel:0}]);
    ledger.disconnect(kind);
    expect(ledger.next(512,[])).toEqual([
      {kind:'off',t:512,note:61}, {kind:'on',t:512,note:61,vel:1},
      {kind:'off',t:512,note:60}, {kind:'on',t:512,note:60,vel:.8},
    ]);
  }
});

it('preserves newer automation and unrelated uncertain controls across a patch restore', () => {
  const ledger = new SinkEvents();
  const prior = [
    {kind:'param',id:'cutoff',t:64,value:100},
    {kind:'param',id:'mix',t:192,value:0.9},
    {kind:'param',id:'quality',t:256,value:0},
  ] as const;
  ledger.sent(0,prior);
  ledger.restoreParams({quality:2, cutoff:500});
  ledger.sent(512,[{kind:'param',id:'cutoff',t:640,value:800}]);
  expect(ledger.disconnect()).toBe(true);
  ledger.restoreParams({quality:1});
  expect(ledger.next(1024,[])).toEqual([
    {kind:'param',id:'cutoff',t:1024,value:800}, {kind:'param',id:'mix',t:1024,value:0.9},
  ]);
  expect(prior[2].value).toBe(0);
  expect(ledger.reconciled).toBe(2);
});

it('replays each unacknowledged patch parameter once and gives later automation precedence', () => {
  const ledger = new SinkEvents();
  ledger.sent(0,[]);
  ledger.restoreParams({frequency:400, detune:5});
  ledger.settled(0); // too early to confirm the new patch
  ledger.sent(512,[{t:768,kind:'param',id:'detune',value:8}]);
  expect(ledger.disconnect()).toBe(true);
  expect(ledger.next(1024,[])).toEqual([
    {kind:'param',t:1024,id:'frequency',value:400},
    {kind:'param',t:1024,id:'detune',value:8},
  ]);
  expect(ledger.next(1536,[])).toEqual([]);
});

it('confirms only mutations ordered before a successful render', () => {
  const ledger = new SinkEvents();
  ledger.restoreParams({frequency:400});
  ledger.sent(0,[]);
  ledger.settled(0);
  ledger.restoreParams({frequency:660});
  ledger.sent(512,[]);
  ledger.discarded(512);
  expect(ledger.disconnect()).toBe(true);
  expect(ledger.next(1024,[])).toEqual([{kind:'param',t:1024,id:'frequency',value:660}]);
  const confirmed = new SinkEvents();
  confirmed.restoreParams({frequency:400});
  confirmed.sent(0,[]);
  confirmed.sent(512,[]);
  confirmed.settled(512);
  expect(confirmed.disconnect()).toBe(true);
  expect(confirmed.next(1024,[])).toEqual([]);
});

it('requires a new processor for unconfirmed sample writes, without retaining their data', () => {
  const ledger = new SinkEvents();
  ledger.changedState();
  ledger.sent(512,[]);
  ledger.changedState();
  ledger.settled(512);
  expect(ledger.disconnect()).toBe(false);
  const confirmed = new SinkEvents();
  confirmed.changedState();
  confirmed.sent(0,[]);
  confirmed.settled(0);
  expect(confirmed.disconnect()).toBe(true);
});

it('retains scalar transitions only and preserves count charges for opaque commands', () => {
  const ledger = new SinkEvents();
  const data = new Uint8Array(4 << 20).subarray(456, 459);
  const note = { kind:'on' as const, t:101, note:66, vel:.75, extension:data };
  ledger.sent(0, [{ kind:'data', t:100, data }, note]);
  note.note = 69;
  const row = ledger['rows'].get(0);
  expect(row).toEqual({ charged:2, edits:[{kind:'on', t:101, note:66, vel:.75}] });
  expect(ledger.disconnect('poly')).toBe(true);
  expect(ledger.next(512, []).map(e => e.kind)).toEqual(['off', 'on']);
  expect(ledger.next(1024, [])).toEqual([]);
});

it.each(['opaque', 'overflow', 'malformed'])('drops the journal on %s refusal before remount', mode => {
  const ledger = new SinkEvents();
  const data = new Uint8Array(4 << 20).subarray(456, 459);
  if (mode === 'opaque') ledger.changedState(true);
  for (let i = 0; i < (mode === 'overflow' ? 33 : 1); i++) ledger.sent(i, [{kind:'data', t:i, data}]);
  if (mode === 'malformed') ledger.sent(500, [{kind:'param', t:500, id:'x'.repeat(257), value:1}]);
  expect(ledger.disconnect()).toBe(false);
  expect(ledger['rows'].size).toBe(0);
  expect(ledger['count']).toBe(0);
  expect(ledger['change']).toBeUndefined();
  expect(ledger.next(1024, [])).toEqual([]);
});

it('refuses unbounded restored parameter identifiers instead of retaining them', () => {
  const ledger = new SinkEvents();
  ledger.restoreParams({ ['x'.repeat(257)]: 1 });
  expect(ledger.disconnect()).toBe(false);
  expect(ledger['change']).toBeUndefined();
});

it('does not retain hidden values or invoke changing getters in a patch', () => {
  const marker = new Uint8Array(32);
  let reads = 0;
  const hidden = Object.defineProperty({}, 'mix', { value:marker });
  const getter = Object.defineProperty({}, 'mix', { enumerable:true, get:() => ++reads === 1 ? .75 : marker });
  for (const bad of [hidden, getter, {'':1}, {mix:Infinity}]) {
    const ledger = new SinkEvents();
    ledger.sent(0, [{ kind:'param', t:0, id:'mix', value:.1 }]);
    ledger.restoreParams(bad);
    expect(ledger['rows'].size).toBe(0);
    expect(ledger['change']).toBeUndefined();
    expect(ledger.disconnect()).toBe(false);
    expect(ledger.next(512, [])).toEqual([]);
  }
  expect(reads).toBe(0);
});

it('uses one validated parameter snapshot to replace old controls and suppress stale replay', () => {
  let reads = 0;
  const changing = new Proxy({ mix:.25 }, {
    getOwnPropertyDescriptor(target, key) {
      if (key === 'mix' && ++reads > 1) return { configurable:true, enumerable:true, value:new Uint8Array(32) };
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
    get() { throw Error('value read twice'); },
  });
  const ledger = new SinkEvents();
  ledger.sent(0, [{ kind:'off', t:0, note:64 }]);
  ledger.sent(512, [{ kind:'param', t:512, id:'mix', value:.1 }]);
  ledger.restoreParams(changing);
  expect(reads).toBe(1);
  expect(ledger['rows'].get(512)!.edits).toEqual([{kind:'param', t:512, id:'mix', value:.25}]);
  expect(ledger.disconnect()).toBe(true);
  ledger.restoreParams({ mix:.75 });
  expect(ledger.next(1024, [])).toEqual([{ kind:'off', t:1024, note:64 }]);
});

it('charges dense event slots exactly once independent of a custom iterator', () => {
  const event = { kind:'param' as const, id:'cutoff', t:0, value:3 };
  const events = [event];
  Object.defineProperty(events, Symbol.iterator, { value:function*() { yield event; yield event; } });
  const ledger = new SinkEvents();
  ledger.sent(0, events);
  expect(ledger['count']).toBe(1);
  expect(ledger['rows'].get(0)).toEqual({ charged:1, edits:[event] });
  ledger.discarded(0);
  expect(ledger['count']).toBe(0);
});

it('refuses missing slots, changing lengths and unknown kinds without leaving a partial journal', () => {
  const event = { kind:'panic' as const, t:0 };
  const sparse = [event];
  sparse.length = 2;
  const growing = new Proxy([event], {
    getOwnPropertyDescriptor(target, key) {
      if (key === '0') target.push(event);
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
  const changing = new Proxy([event], {
    get(target, key) { return key === 'length' ? NaN : Reflect.get(target, key); },
  });
  const unknown = Object.defineProperty({ ...event }, 'kind', { value:'unknown' });
  for (const values of [sparse, growing, changing, [unknown]]) {
    const ledger = new SinkEvents();
    ledger.sent(0, values);
    expect(ledger.disconnect()).toBe(false);
    expect(ledger['rows'].size).toBe(0);
    expect(ledger.next(512, [])).toEqual([]);
  }
});

it('refuses invalid quality, timestamp, or an excess unique ID without losing the map bound', () => {
  const first = new SinkEvents();
  first.sent(-1, []);
  expect(first.disconnect()).toBe(false);
  expect(new SinkEvents().disconnect('poly', NaN)).toBe(false);
  const ledger = new SinkEvents();
  const patch = Object.fromEntries(Array.from({ length:4096 }, (_, id) => [String(id), .5]));
  ledger.restoreParams(patch);
  ledger.restoreParams({ '0':.8 });
  expect(ledger['change']?.params.size).toBe(4096);
  ledger.restoreParams({ overflow:1 });
  expect(ledger.disconnect()).toBe(false);
  expect(ledger['change']).toBeUndefined();
});

it('refuses duplicate unsettled rows without leaking a charge or silently losing the first transition', () => {
  const ledger = new SinkEvents();
  ledger.sent(0, [{ kind:'off', t:0, note:64 }]);
  ledger.sent(0, [{ kind:'on', t:0, note:64, vel:1 }]);
  ledger.settled(0);
  expect(ledger['count']).toBe(0);
  expect(ledger['rows'].size).toBe(0);
  expect(ledger.disconnect()).toBe(false);
});

it.each(['cancel','state','restore','send'])('does not resurrect the journal when projection reenters %s', action => {
  const ledger = new SinkEvents();
  const events = new Proxy([{ kind:'panic' as const, t:0 }], {
    getOwnPropertyDescriptor(target, key) {
      if (action === 'cancel') ledger.dispose();
      if (action === 'state') ledger.changedState();
      if (action === 'restore') ledger.restoreParams({ mix:.5 });
      if (action === 'send') ledger.sent(512, []);
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
  ledger.sent(0, events);
  expect(ledger.disconnect()).toBe(false);
  expect(ledger['rows'].size).toBe(0);
  expect(ledger['count']).toBe(0);
});

it.each(['reply', 'refusal', 'expired', 'state'])(
  'refuses a second unresolved timestamp, including an empty retry with %s', outcome => {
    const ledger = new SinkEvents();
    if (outcome === 'state') {
      ledger.restoreParams({ cutoff:.6 });
      ledger.sent(0, []);
    } else ledger.sent(0, [{ kind:'off', t:0, note:60 }]);
    // Expiry removes the host key but does not confirm delivery in Studio.
    ledger.sent(0, []);
    if (outcome === 'refusal') ledger.discarded(0);
    if (outcome === 'reply' || outcome === 'state') ledger.settled(0);
    expect(ledger.disconnect()).toBe(false);
    expect(ledger['count']).toBe(0);
    expect(ledger.next(512, [])).toEqual([]);
  },
);

it('permits settled reuse and retains no rows for an arbitrary run of empty intervals', () => {
  const ledger = new SinkEvents();
  for (let i = 0; i < 8192; ++i) ledger.sent(i, []);
  expect(ledger['rows'].size).toBe(0);
  ledger.settled(0);
  ledger.restoreParams({ cutoff:.6 });
  ledger.sent(0, [{ kind:'off', t:0, note:60 }]);
  ledger.settled(0);
  ledger.sent(0, [{ kind:'off', t:0, note:64 }]);
  expect(ledger.disconnect()).toBe(true);
  expect(ledger.next(0, [])).toEqual([{ kind:'off', t:0, note:64 }]);
});

it.each([3840, 3841, 3968])('bounds final pending edits after synthesizing releases with %i modifiers', count => {
  const ledger = new SinkEvents();
  const fx = { kind:'fx', t:0, note:0, id:'slide', value:.5 } as const;
  const ons = Array.from({ length:128 }, (_, note) => ({ kind:'on' as const, t:0, note, vel:1 }));
  ledger.sent(0, [...Array.from({ length:count }, () => fx), ...ons]);
  expect(ledger['count']).toBe(count + ons.length);
  expect(ledger.disconnect()).toBe(count === 3840);
  expect(ledger['count']).toBe(0);
  const next = ledger.next(512, []);
  expect(next.length).toBe(count === 3840 ? 4096 : 0);
  expect(ledger.next(1024, [])).toEqual([]);
});
