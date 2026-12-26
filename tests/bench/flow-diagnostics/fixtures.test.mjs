import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { Guest, configure } from '../../../flow-guests/device/tests/guest.mjs';
import { runRestricted } from '../../fixtures/restricted.mjs';
import { sampleFiles } from './inventory.mjs';
import { browserCode, fixture } from './studio.mjs';

function counterpart(wasm) {
  const guest = new Guest(new WebAssembly.Module(wasm));
  assert.equal(guest.signal(configure()).type, 'ready');
  return guest;
}

const root = resolve(import.meta.dirname, '../../..');

async function compare(task, events, input) {
  const { html, wasm } = sampleFiles(task);
  const guest = counterpart(wasm);
  try {
    const render = { type:'render', t0:0, frames:512, events, bpm:120, playing:true };
    const expected = guest.render({ ...render, input });
    const request = input ? { ...render, input:[...input] } : render;
    const [{ hello, pcm }] = await runRestricted(root, [{ html, request }]);
    assert.equal(hello.role, guest.hello.role);
    const samples = Float32Array.from(pcm);
    assert.equal(samples.length, expected.length);
    assert.ok(samples.some(x => Math.abs(x) > 0.0001));
    for (const [i,v] of samples.entries()) assert.ok(Math.abs(expected[i] - v) <= 1e-7);
    return samples;
  } finally {
    guest.close();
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
  const guest = await fixture({ arm:'I', series:'transport' }, root);
  assert.equal(guest.options.applicationPin, guest.artifact.sha256);
  assert.equal(guest.source.match(/<\/script>/g).length, 1);
  assert.match(await browserCode(), /Probe/);
});
