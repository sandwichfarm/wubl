import { DELTA, ENTRY, LANES, MASK_WORDS, QUANTUM, RECORD_LIMIT } from './bench-format.mjs';

// The page allocates this bounded buffer before Play. Neither writes nor
// quantum observations post messages, allocate records, copy input PCM or wait.
export class Recorder {
  generation = 1;
  offset = 0;
  attempted = 0;
  writes = 0;
  quanta = 0;
  captured = 0;
  resets = 0;
  discontinuities = 0;
  unavailable = 0;
  overflow = false;
  gainHistory = new Float32Array(LANES * 2);
  mask = new Uint32Array(MASK_WORDS);
  maskHistory = new Uint32Array(MASK_WORDS);
  first = true;

  constructor(options, frame) {
    this.words = new Uint32Array(options.buffer);
    this.floats = new Float32Array(options.buffer);
    this.view = new DataView(options.buffer);
    this.captureFrames = options.captureFrames;
    this.cursor = this.start = frame;
    this.wall = Date.now();
  }

  room(count) {
    if (this.offset + count > this.words.length) this.overflow = true;
    return !this.overflow;
  }

  number(value) {
    this.view.setFloat64(this.offset * 4, value, true);
    this.offset += 2;
  }

  reset(frame, reason) {
    if (!this.room(3)) return;
    this.words[this.offset++] = ENTRY.epoch | (reason << 4);
    this.number(frame);
    this.cursor = frame;
    this.generation++;
    this.first = true;
    if (reason === 2) this.discontinuities++;
    else this.resets++;
  }

  admit(lane, start, frames, cursor, status) {
    this.attempted++;
    const delta = start - cursor;
    if (frames === 512 && cursor === this.cursor && Number.isInteger(lane) && lane >= 0 && lane < LANES &&
        Number.isSafeInteger(delta) && delta >= -DELTA && delta < DELTA) {
      if (!this.room(1)) return;
      this.words[this.offset++] = ENTRY.block | (status << 4) | (lane << 7) | ((delta + DELTA) << 14);
    } else {
      if (!this.room(9)) return;
      this.words[this.offset++] = ENTRY.range | (status << 4);
      this.number(lane);
      this.number(start);
      this.number(frames);
      this.number(cursor);
    }
    this.writes++;
  }

  gains(values) {
    const pos = this.offset++;
    for (let i = 0; i < this.gainHistory.length; i++) {
      const current = values[i] ?? 0;
      if (!this.first && Object.is(this.gainHistory[i], current)) continue;
      this.words[this.offset++] = i;
      this.floats[this.offset++] = this.gainHistory[i] = current;
    }
    if (this.offset === pos + 1) this.offset = pos;
    else this.words[pos] = ENTRY.gains | ((this.offset - pos - 1) << 3);
  }

  routes(state) {
    const mask = this.mask;
    mask.fill(0);
    for (let lane = 0; lane < state.count; lane++) {
      const at = lane >>> 5;
      const bit = 1 << (lane & 31);
      const n = state.covered[lane];
      if (n) mask[at] |= bit;
      if (state.expected[lane]) mask[at + 3] |= bit;
      if (state.direct[lane]) mask[at + 6] |= bit;
      if (state.signal[lane]) {
        mask[at + 9] |= bit;
        if (state.changes[lane]) {
          this.words[this.offset++] = ENTRY.activity | (lane << 4);
          for (let i = 0; i < 4; i++) this.words[this.offset++] = state.intervals[lane * 4 + i];
        }
      }
      if (n && n < QUANTUM) this.words[this.offset++] = ENTRY.partial | (lane << 4) | (n << 11);
    }
    for (let i = 0; i < MASK_WORDS; i++) {
      if (!this.first && mask[i] === this.maskHistory[i]) continue;
      this.words[this.offset++] = ENTRY.masks;
      this.words.set(mask, this.offset);
      this.offset += MASK_WORDS;
      this.maskHistory.set(mask);
      break;
    }
  }

  // First, last, silent and energy describe the clipped samples actually sent
  // to the AudioContext. Peak and clipping were observed before clamping.
  output(left, right, capture) {
    const pos = this.offset;
    this.offset += 3;
    let first = -1, last = -1, silent = 0, energy = 0;
    for (let i = 0; i < QUANTUM; i++) {
      const l = left[i], r = right[i];
      if (l === 0 && r === 0) silent++;
      else {
        if (first === -1) first = i;
        last = i;
      }
      energy += l * l + r * r;
      if (capture) {
        this.floats[this.offset++] = l;
        this.floats[this.offset++] = r;
      }
    }
    this.words[pos] = (first + 1) | ((last + 1) << 8) | (silent << 16);
    this.view.setFloat64((pos + 1) * 4, energy, true);
    if (capture) this.captured += QUANTUM;
  }

  quantum(now, left, right, state) {
    if (now !== this.cursor) this.reset(now, 2);
    if (left?.length !== QUANTUM || right?.length !== QUANTUM || now % QUANTUM) {
      this.unavailable++;
      return;
    }
    if (!this.room(RECORD_LIMIT)) return;
    const capture = this.captured < this.captureFrames;
    this.gains(state.gains);
    this.routes(state);
    this.words[this.offset++] = ENTRY.output | (state.clips << 4) | (state.quiet ? 8192 : 0) | (capture ? 16384 : 0);
    this.words[this.offset++] = Date.now() - this.wall;
    this.number(state.master);
    this.number(state.peak);
    if (state.clips) {
      this.words.set(state.clipMasks, this.offset);
      this.offset += 8;
    }
    this.output(left, right, capture);
    this.cursor += QUANTUM;
    this.first = false;
    this.quanta++;
  }

  finish() {
    const { start, wall, offset, writes, attempted, generation, quanta, captured, cursor,
      resets, discontinuities, unavailable, overflow } = this;
    return { start, wall, offset, writes, attempted, generation, quanta, captured, cursor,
      resets, discontinuities, unavailable, overflow, buffer: this.words.buffer };
  }
}
