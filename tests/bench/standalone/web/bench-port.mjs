import { LANES, RECORD_VERSION } from './bench-format.mjs';
import { Recorder } from './bench-record.mjs';

// The staged module exposes views of the effective controls (after any
// cutover), consumption and meter observations. No private ring PCM leaves it.
function rustViews(core) {
  const view = (Type, index, length) => {
    const ptr = core.area(index);
    if (!ptr) throw Error('Rebuild the instrumented worklet before staging Web');
    return new Type(core.memory.buffer, ptr, length);
  };
  return {
    covered: view(Uint8Array, 14, LANES),
    signal: view(Uint8Array, 15, LANES),
    direct: view(Uint8Array, 16, LANES),
    expected: view(Uint8Array, 17, LANES),
    gains: view(Float32Array, 18, LANES * 2),
    level: view(Float64Array, 19, 1),
    meters: view(Float64Array, 20, 2),
    admission: view(Uint32Array, 21, 1),
    tracks: view(Uint32Array, 22, 1),
    quietUntil: view(Uint32Array, 23, 2),
    pointers: view(Uint32Array, 24, LANES),
    samples: new Float32Array(core.memory.buffer),
    clipMasks: view(Uint32Array, 25, 8),
  };
}

export class WorkletProbe {
  constructor(core) {
    this.state = core ? rustViews(core) : {
      covered: new Uint8Array(LANES), signal: new Uint8Array(LANES), clipMasks: new Uint32Array(8),
    };
    this.state.intervals = new Uint32Array(LANES * 4);
    this.state.changes = new Uint8Array(LANES);
  }

  // Commands arrive on the existing trusted control port in FIFO order.
  // Replies travel on their own port, never through the Studio event stream.
  command(message, now) {
    if (message.op === 'arm') {
      this.port = message.reply;
      this.log = new Recorder(message, now);
    }
    const log = this.log;
    const receipt = {
      version: RECORD_VERSION, serial: message.serial, frame: log.cursor, currentFrame: now,
      generation: log.generation, quanta: log.quanta, attempted: log.attempted, offset: log.offset,
      wallMs: Date.now(),
    };
    if (message.op !== 'read') return this.port.postMessage(receipt);
    const capture = log.finish();
    this.port.postMessage({ ...receipt, capture }, [capture.buffer]);
    this.port.close();
    this.log = this.port = undefined;
  }

  // An absent output is an incomplete observation. Continue to retain later
  // events and expose the gap on the terminal receipt.
  unavailable() {
    if (this.log) this.log.unavailable++;
  }

  invalid(message, now) {
    if (message?.t === 'blk') {
      this.log?.admit(message.track, message.t0, message.data?.length / 2, now, 3);
    }
  }

  rust(now, left, right) {
    const state = this.state;
    state.count = state.tracks[0];
    state.quiet = state.quietUntil[1] !== 0 || state.quietUntil[0] > now;
    state.master = state.level[0];
    state.peak = state.meters[0];
    state.clips = state.meters[1];
    for (let t = 0; t < state.count; t++) {
      if (state.signal[t]) this.activity(t, state.covered[t], state.samples, state.pointers[t] / 4);
    }
    this.log.quantum(now, left, right, state);
  }

  begin(gains) {
    this.state.gains = gains;
    this.state.clipMasks.fill(0);
    this.state.covered.fill(0);
    this.state.signal.fill(0);
    this.state.peak = 0;
    this.state.clips = 0;
  }

  track(track, covered, peak, ring, offset) {
    this.state.covered[track] = covered;
    this.state.signal[track] = peak > 0;
    if (peak > 0) this.activity(track, covered, ring, offset * 2);
  }

  // Same bounded observation scan in both engines. Read only the original
  // span of a lane proven active by the post-fader peak. Float32 factors are
  // finite and their product cannot underflow a JavaScript double.
  activity(lane, frames, source, offset) {
    const { gains, intervals, changes } = this.state;
    const gl = !!gains[lane * 2], gr = !!gains[lane * 2 + 1];
    const start = lane * 4;
    intervals.fill(0, start, start + 4);
    let varying = frames !== 128;
    for (let i = 0; i < frames; i++, offset += 2) {
      if ((gl && source[offset] !== 0) || (gr && source[offset + 1] !== 0)) {
        intervals[start + (i >>> 5)] |= 1 << (i & 31);
      } else varying = true;
    }
    changes[lane] = varying;
  }

  sample(al, ar, i) {
    const state = this.state;
    if (al > state.peak) state.peak = al;
    if (ar > state.peak) state.peak = ar;
    if (al > 1) { state.clips++; state.clipMasks[i >>> 5] |= 1 << (i & 31); }
    if (ar > 1) { state.clips++; state.clipMasks[4 + (i >>> 5)] |= 1 << (i & 31); }
  }

  legacy(mixer, now, left, right) {
    const state = this.state;
    state.gains = mixer.gains;
    state.direct = mixer.direct;
    state.expected = mixer.expecting;
    state.count = mixer.n;
    state.master = mixer.master;
    state.quiet = now < mixer.quietUntil;
    this.log.quantum(now, left, right, state);
  }
}
