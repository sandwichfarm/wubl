import assert from 'node:assert/strict';
import { Guest, configure } from '../device/tests/guest.mjs';
import { createDeviceCore } from '../device/tests/reference.mjs';

export class Comparison {
  samples = 0;
  different = 0;
  peakError = 0;

  constructor(module, definition, sampleRate, blockFrames = 512) {
    this.guest = new Guest(module, sampleRate);
    this.reference = createDeviceCore(definition, (reply) => { this.reply = reply; });
    this.signal(configure(sampleRate, blockFrames));
  }

  signal(message) {
    this.reply = undefined;
    this.reference.handle(message);
    const reply = this.guest.signal(message);
    assert.deepEqual(reply, this.reply);
    return reply;
  }

  block(request) {
    const message = { type: 'render', bpm: 120, playing: true, ...request };
    this.reference.handle(message);
    const actual = this.guest.render(message);
    const expected = this.reply.pcm;
    assert.equal(actual.length, expected.length);
    for (let i = 0; i < actual.length; i++) {
      if (Object.is(actual[i], expected[i])) continue;
      this.different++;
      const error = Math.abs(actual[i] - expected[i]);
      this.peakError = Math.max(this.peakError, error);
      if (!this.first) this.first = { t: request.t0 + (i >> 1), i, actual: actual[i], expected: expected[i] };
    }
    this.samples += actual.length;
    return actual;
  }

  close() {
    this.signal({ type: 'state.get', id: 'after-render' });
    this.guest.close();
    return { samples: this.samples, different: this.different, peakError: this.peakError, first: this.first };
  }
}
