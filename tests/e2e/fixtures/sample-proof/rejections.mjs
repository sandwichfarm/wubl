import assert from 'node:assert/strict';
import { Guest, configure } from '../../../../flow-guests/device/tests/guest.mjs';

const first = { type: 'sample.chunk', id: 'take', serial: 1, frames: 2, offset: 0 };
const last = { ...first, offset: 1 };
const frame = new Uint8Array(8);

function accepted(guest, chunk) {
  assert.deepEqual(guest.signal(chunk, frame), {
    type: 'sample.ack', id: chunk.id, serial: chunk.serial, offset: chunk.offset + 1,
  });
}

// DeviceHost validates outgoing PCM. Exercise malformed messages at the ABI
// so the receiver must independently reject them before returning credit.
export function assertSampleRejections(bytes) {
  const module = new WebAssembly.Module(bytes);
  assert.throws(() => new Guest(module, 44100), /operation 1 failed with code -1$/);
  let rejected = 1;
  function reject(prefix, meta, data = frame, code = -2) {
    const guest = new Guest(module);
    guest.signal(configure());
    for (const chunk of prefix) accepted(guest, chunk);
    assert.throws(() => guest.signal(meta, data), {
      name: 'RangeError', message: 'FLOW operation 5 failed with code ' + code,
    });
    assert.throws(() => guest.signal(last, frame), /failed with code -2$/);
    rejected++;
  }

  for (const field of [{ id: '' }, { serial: 2 }, { frames: 0 }, { frames: 655361 }, { offset: 1 }]) {
    reject([], { ...first, ...field });
  }
  for (const field of [{ id: 'other' }, { serial: 2 }, { frames: 3 }, { offset: 0 }, { offset: 2 }]) {
    reject([first], { ...last, ...field });
  }
  for (const size of [0, 7, 9, 16]) reject([first], last, new Uint8Array(size));
  for (const sample of [NaN, Infinity, -4.01, 4.01]) {
    const bad = frame.slice();
    new DataView(bad.buffer).setFloat32(4, sample, true);
    reject([first], last, bad);
  }
  reject([first], { type: 'sample.drop', id: first.id }, new Uint8Array());
  reject([first], { type: 'state.get', id: 'interleaved' }, new Uint8Array());
  reject([first, last], { ...first, serial: 2 });
  reject([], { ...first, frames: 8193 }, new Uint8Array(65544), -3);
  return rejected;
}
