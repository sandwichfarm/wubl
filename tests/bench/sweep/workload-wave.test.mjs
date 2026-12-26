import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { renderWorkloadScene } from './workload-scene.mjs';

function riff(frames=192000) {
  const b = Buffer.alloc(44+frames*4);
  b.write('RIFF',0); b.writeUInt32LE(b.length-8,4);
  b.write('WAVEfmt ',8); b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20); b.writeUInt16LE(2,22);
  b.writeUInt32LE(48000,24); b.writeUInt32LE(192000,28);
  b.writeUInt16LE(4,32); b.writeUInt16LE(16,34);
  b.write('data',36); b.writeUInt32LE(b.length-44,40);
  if (frames) {
    b.writeInt16LE(-205,44);
    b.writeInt16LE(4126,b.length-2);
  }
  return b;
}

function install(t) {
  const studio = {scene:1,project:{bpm:120,tracks:[
    {slots:[null,null]},{slots:[null,{lengthTicks:480}]},{slots:[null,{lengthTicks:960}]},
  ]}};
  let clock = 420;
  t.mock.method(performance,'now',() => clock++);
  globalThis.window = {__wubl:studio};
  t.after(() => { delete globalThis.window; });
  return bytes => {
    studio.exportScenes = async mode => {
      assert.equal(mode,'scene');
      clock += 50;
      if (!bytes) return null;
      return {async arrayBuffer() {
        clock += 12;
        return new Uint8Array(bytes).buffer;
      }};
    };
  };
}

test('the product timer stops on the original blob before extraction, hashing or a full scan', async t => {
  const fill = install(t), bytes = riff();
  fill(bytes);
  const digest = data => createHash('sha256').update(data).digest('hex');
  const render = await renderWorkloadScene();
  assert.equal(render.complete,true);
  assert.equal(render.requestedFrames,192000);
  assert.equal(render.frames,192000);
  assert.equal(render.samples,384000);
  assert.equal(render.bytes,768044);
  assert.equal(render.sha,digest(bytes));
  assert.equal(render.pcmSha256,digest(bytes.subarray(44)));
  assert.equal(render.peak,4126);
  assert.equal(render.productMs,51);
  assert.equal(render.bytesMs,13);
  assert.equal(render.digestMs,1);
  assert.equal(render.scanMs,1);
  assert.equal(render.elapsedMs,66);
  assert.equal(render.pcmDigestMs,1);
  const untimed = await renderWorkloadScene(false);
  assert.equal(untimed.productMs,undefined);
  assert.equal(untimed.elapsedMs,undefined);
  assert.equal(untimed.sha,render.sha);
});

test('missing chunks, malformed sample formats and absent scene output fail closed', async t => {
  const fill = install(t);
  fill(null);
  await assert.rejects(renderWorkloadScene(),/returned no WAV/);
  fill(new Uint8Array(12));
  await assert.rejects(renderWorkloadScene(),/header/);
  for (const index of [0,8,12,16,20,22,24,28,32,34,36]) {
    const bytes = riff(4);
    bytes[index] ^= 1;
    fill(bytes);
    await assert.rejects(renderWorkloadScene(),/header|format/);
  }
  window.__wubl.scene = 0;
  await assert.rejects(renderWorkloadScene(),/scene changed/);
});

test('partial, padded, truncated and inconsistent lengths never qualify', async t => {
  const fill = install(t);
  for (const size of [0,191999,192001]) {
    fill(riff(size));
    const render = await renderWorkloadScene();
    assert.equal(render.complete,false);
    if (!size) assert.equal(render.rms,0);
  }
  for (const offset of [4,40]) {
    const bytes = riff();
    bytes[offset] ^= 8;
    fill(bytes);
    assert.equal((await renderWorkloadScene()).complete,false);
  }
  const clipped = riff();
  clipped.writeInt16LE(-32768,44);
  clipped.writeInt16LE(32767,46);
  fill(clipped);
  assert.equal((await renderWorkloadScene()).clipped,2);
});
