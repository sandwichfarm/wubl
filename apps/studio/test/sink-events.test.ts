import { expect, it } from 'vitest';
import { SinkEvents } from '../src/audio/sink-events.ts';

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
