import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { parseStrictDocument } from '@sandwichfarm/flow/strict';
import { Guest, configure } from '../../../flow-guests/tests/guest.mjs';
import { createInterpreter } from '../../../vendor/flow/web/src/strict/interpreter.ts';
import { sampleFiles } from './inventory.mjs';
import { browserCode, fixture } from './studio.mjs';

function counterpart(wasm) {
  const guest = new Guest(new WebAssembly.Module(wasm));
  assert.equal(guest.signal(configure()).type, 'ready');
  return guest;
}

async function restricted(html) {
  const vm = await createInterpreter(parseStrictDocument(html).source);
  vm.call({ name:'open', meta:{ profile:'wubl.audio/1', rate:48000, minor:0, capacity:2, maxBytes:65536 } });
  const [, signals] = vm.call({ name:'signal', meta:configure() });
  assert.equal(signals[0][0].type, 'ready');
  return vm;
}

async function compare(task, events, input) {
  const { html, wasm } = sampleFiles(task);
  const guest = counterpart(wasm);
  const vm = await restricted(html);
  try {
    assert.equal(vm.description.role, guest.hello.role);
    const expected = guest.render({ t0:0, frames:512, events, input, bpm:120, playing:true });
    const output = new Uint8Array(512 * 8);
    vm.call({
      name:'process', input:input ? new Uint8Array(input.buffer) : new Uint8Array(), output,
      meta:{ start:0, count:512, meta:{ events, hasInput:!!input, bpm:120, playing:true } },
    });
    const samples = new Float32Array(output.buffer);
    assert.ok(samples.some(x => Math.abs(x) > 0.0001));
    for (const [i,v] of samples.entries()) assert.ok(Math.abs(expected[i] - v) <= 1e-7);
    return samples;
  } finally {
    guest.close();
    vm.dispose();
  }
}

test('the two authored gain guests agree on stereo gain changes and clipping', async () => {
  const input = new Float32Array(1024).fill(3);
  const output = await compare('gain', [
    { t:0, kind:'param', id:'gain', value:0.5 }, { t:1, kind:'param', id:'gain', value:2 },
  ], input);
  assert.deepEqual(Array.from(output.subarray(0,4)), [1.5,1.5,4,4]);
});

test('the two authored sine guests agree on timed notes, automation, release and panic', async () => {
  const output = await compare('sine', [
    { t:3, kind:'on', note:65, vel:0.75 }, { t:12, kind:'param', id:'level', value:0.8 },
    { t:34, kind:'off', note:65 }, { t:64, kind:'panic' },
  ]);
  assert.ok(output.subarray(128).every(x => x === 0));
});

test('restricted admission has no application pin. The SDK control pins its own immutable fixture', async () => {
  for (const arm of ['D','E']) {
    const guest = await fixture({ arm, series:'restricted' });
    assert.equal(guest.options.protocol, 'flow');
    assert.equal(Object.hasOwn(guest.options,'applicationPin'), false);
    assert.equal(guest.options.hash, guest.artifact.sha256);
  }
  const guest = await fixture({ arm:'D', series:'transport' }, resolve(import.meta.dirname,'../../..'));
  assert.equal(guest.options.applicationPin, guest.artifact.sha256);
  assert.equal(guest.source.match(/<\/script>/g).length, 1);
  assert.match(await browserCode(), /Probe/);
});
