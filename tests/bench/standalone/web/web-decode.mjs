import { DELTA, ENTRY, LANES, MASK_WORDS, QUANTUM, RATE, STATUS } from './bench-format.mjs';

function check(value) {
  if (!value) throw Error('Inconsistent Web mixer observation');
}

// Decode only after the measured phase. Masks and PCM are borrowed until the
// consumer returns. A reset invalidates all prior gains and route snapshots.
class Stream {
  generation = 1;
  pos = 0;
  count = 0;
  writes = 0;
  captured = 0;
  saturation = 0;
  changes = [];
  partial = new Uint8Array(LANES);
  coverage = new Uint8Array(LANES);
  values = new Float32Array(LANES * 2);
  clockStepMs = Infinity;
  lastMs = -Infinity;
  maxGapMs = 0;
  gapsOverBlock = 0;

  constructor(buffer, meta, sink) {
    this.raw = new Uint32Array(buffer);
    this.floats = new Float32Array(buffer);
    this.view = new DataView(buffer);
    this.sink = sink;
    this.frame = meta.start;
    this.wall = meta.wall - meta.clockOrigin;
  }

  double() {
    const value = this.view.getFloat64(this.pos * 4, true);
    this.pos += 2;
    return value;
  }

  admit(header, wide) {
    const status = STATUS[(header >>> 4) & 7];
    check(status);
    const lane = wide ? this.double() : (header >>> 7) & 127;
    const startFrame = wide ? this.double() : this.frame + (header >>> 14) - DELTA;
    const frames = wide ? this.double() : 512;
    const consumerCursor = wide ? this.double() : this.frame;
    this.sink.admit({ generation: this.generation, lane, startFrame, frames, consumerCursor, status });
    this.writes++;
  }

  gains(header) {
    const count = header >>> 4;
    check(count && count <= this.values.length);
    for (let i = 0; i < count; i++) {
      const field = this.raw[this.pos++];
      check(field < this.values.length);
      this.values[field] = this.floats[this.pos++];
    }
    this.validGains = true;
    this.sink.gains({ generation: this.generation, consumedFrame: this.frame, values: this.values });
  }

  masks() {
    const { raw, pos } = this;
    this.present = raw.subarray(pos, pos + 3);
    this.expected = raw.subarray(pos + 3, pos + 6);
    this.direct = raw.subarray(pos + 6, pos + 9);
    this.signal = raw.subarray(pos + 9, pos + MASK_WORDS);
    this.pos += MASK_WORDS;
  }

  lanes() {
    check(this.present && this.validGains);
    for (let t = 0; t < LANES; t++) {
      const active = this.present[t >>> 5] & (1 << (t & 31));
      this.coverage[t] = active ? (this.partial[t] || QUANTUM) : 0;
    }
  }

  clipMasks(clips) {
    if (!clips) return null;
    const pos = this.pos;
    this.pos += 8;
    this.saturation += clips;
    return [this.raw.subarray(pos, pos + 4), this.raw.subarray(pos + 4, pos + 8)];
  }

  pcm(capture) {
    if (!capture) return null;
    const pos = this.pos;
    this.pos += QUANTUM * 2;
    this.captured += QUANTUM;
    return this.floats.subarray(pos, this.pos);
  }

  output(header) {
    this.lanes();
    const readMs = this.wall + this.raw[this.pos++];
    check(Number.isFinite(readMs) && readMs >= this.lastMs);
    if (this.count) {
      const elapsed = readMs - this.lastMs;
      if (elapsed > 0) this.clockStepMs = Math.min(this.clockStepMs, elapsed);
      if (elapsed > 512000 / RATE) this.gapsOverBlock++;
      this.maxGapMs = Math.max(this.maxGapMs, elapsed);
    } else this.firstMs = readMs;
    this.lastMs = readMs;
    const masterGain = this.double(), peak = this.double();
    const clips = (header >>> 4) & 511;
    const clipMasks = this.clipMasks(clips);
    const stereo = this.raw[this.pos++];
    const first = (stereo & 255) - 1, last = ((stereo >>> 8) & 255) - 1, silent = stereo >>> 16;
    const energy = this.double();
    const master = this.pcm(header & 16384);
    check(this.pos <= this.raw.length && Number.isFinite(energy + peak + masterGain));
    check(first <= last && last < QUANTUM && silent <= QUANTUM && clips <= QUANTUM * 2);
    const { present, expected, direct, signal, coverage } = this;
    this.sink.quantum({
      generation: this.generation, consumedFrame: this.frame, frames: QUANTUM, readMs,
      present, expected, direct, signal, coverage, quiet: !!(header & 8192),
      master, masterGain, clips, peak, first, last, silent, energy, queued: 0,
      signalIntervals: this.changes, clipMasks,
    });
    this.partial.fill(0);
    this.changes.length = 0;
    this.count++;
    this.frame += QUANTUM;
  }

  entry() {
    const header = this.raw[this.pos++];
    switch (header & 15) {
      case ENTRY.block: return this.admit(header, false);
      case ENTRY.range: return this.admit(header, true);
      case ENTRY.epoch:
        this.generation++;
        this.frame = this.double();
        this.validGains = false;
        this.present = null;
        return;
      case ENTRY.gains: return this.gains(header);
      case ENTRY.masks: return this.masks();
      case ENTRY.output: return this.output(header);
      case ENTRY.partial:
        this.partial[(header >>> 4) & 127] = header >>> 11;
        return;
      case ENTRY.activity: {
        const i = this.pos;
        this.changes.push([header >>> 4, this.raw[i], this.raw[i + 1], this.raw[i + 2], this.raw[i + 3]]);
        this.pos += 4;
        return;
      }
      default: throw Error('Unknown Web mixer record');
    }
  }

  checkpoint(mark) {
    check(this.pos === mark.offset && this.generation === mark.generation && this.frame === mark.frame);
    check(this.count === mark.quanta && this.writes === mark.attempted);
  }
}

export function decodeWeb(buffer, meta, sink) {
  check(buffer.byteLength === meta.offset * 4);
  const source = new Stream(buffer, meta, sink);
  for (const mark of meta.marks) {
    check(mark.offset <= meta.offset);
    while (source.pos < mark.offset) source.entry();
    source.checkpoint(mark);
  }
  while (source.pos < meta.offset) source.entry();
  check(source.pos === meta.offset && source.count === meta.quanta && source.captured === meta.captured);
  check(source.frame === meta.cursor && source.generation === meta.generation && source.writes === meta.writes);
  check(!meta.overflow && !meta.unavailable && !meta.discontinuities && meta.attempted === meta.writes);
  check(source.count > 0);
  const { firstMs, lastMs, maxGapMs, gapsOverBlock } = source;
  return { firstMs, lastMs, maxGapMs, gapsOverBlock,
    minPositiveClockDeltaMs: Number.isFinite(source.clockStepMs) ? source.clockStepMs : null, clips: source.saturation };
}
