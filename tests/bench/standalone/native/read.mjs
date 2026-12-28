import assert from 'node:assert/strict';
import { closeSync, fstatSync, openSync, readSync, readdirSync, unlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const states = ['accepted','replaced','invalid','stale','expired','duplicate','overflow'];
const temporary = new WeakMap();

// Fixed-size incremental input. Do not retain hundreds of MB of a long playback in the driver.
function consume(file, callback) {
  const fd = openSync(file, 'r');
  const bytes = Buffer.allocUnsafe(65536);
  try {
    assert(fstatSync(fd).size <= (512 << 20) + 4, 'Native capture exceeded its storage limit');
    assert.equal(readSync(fd, bytes, 0, 72), 72, 'Missing native capture header');
    assert.equal(bytes.toString('ascii', 0, 8), 'WVOBS003');
    const signature = bytes.toString('ascii', 8, 72);
    assert.match(signature, /^[a-f0-9]{64}$/);
    let used = 0;
    for (;;) {
      const n = readSync(fd, bytes, used, bytes.length - used);
      if (!n) break;
      used += n;
      let start = 0;
      while (used - start >= 4) {
        const size = bytes.readUInt32LE(start);
        assert(size >= 45 && size <= 9216, 'Invalid or overflowing native capture');
        if (used - start < size) break;
        callback(bytes.subarray(start, start + size));
        start += size;
      }
      if (start < used) bytes.copyWithin(0, start, used);
      used -= start;
    }
    assert.equal(used, 0, 'Truncated native capture');
    return signature;
  } finally { closeSync(fd); }
}

class Packet {
  constructor(bytes) {
    this.bytes = bytes;
    this.at = 4;
  }
  byte() {
    return this.bytes.readUInt8(this.at++);
  }
  number() {
    const low = this.bytes.readUInt32LE(this.at);
    const high = this.bytes.readUInt32LE(this.at + 4);
    this.at += 8;
    const value = low + high * 4294967296;
    if (!Number.isSafeInteger(value)) throw new Error('Unsafe native counter');
    return value;
  }
  unixMs() {
    const ns = this.bytes.readBigUInt64LE(this.at);
    this.at += 8;
    return Number(ns) / 1e6;
  }
  sample() {
    const value = this.bytes.readFloatLE(this.at);
    this.at += 4;
    if (!Number.isFinite(value)) throw new Error('Non-finite native signal');
    return value;
  }
  frames() {
    const words = [];
    for (let n=0; n<4; n++) {
      words.push(this.bytes.readUInt32LE(this.at));
      this.at += 4;
    }
    return words;
  }
  mask() {
    const mask = [this.bytes.readUInt32LE(this.at), this.bytes.readUInt32LE(this.at + 4), this.bytes.readUInt32LE(this.at + 8)];
    this.at += 12;
    assert(mask[2] < 512, 'Unexpected native lane');
    return mask;
  }
}

function timestamp(p, clock) {
  const readNs = p.number(), before = p.number(), wallMs = p.unixMs(), after = p.number();
  assert(readNs <= before && before <= after, 'Reversed native clock');
  assert.equal(p.number(), 0, 'Native observer queue exhausted');
  const wallOffset = wallMs - (before + after) / 2e6;
  // Half a bracket plus a microsecond to cover Unix-nanoseconds to double rounding.
  const precision = (after - before) / 2e6 + 0.001;
  clock.originMs ??= wallOffset;
  clock.maxSkewMs = Math.max(clock.maxSkewMs, Math.abs(wallOffset - clock.originMs) + precision);
  return clock.originMs - clock.timeOrigin + readNs / 1e6;
}

function receipt(p, status, readMs) {
  assert(states[status], 'Invalid native admission outcome');
  const lane = p.byte(), consumerCursor = p.number(), generation = p.number();
  const startFrame = p.number(), workerToken = p.number(), afterNs = p.number();
  assert(lane < 73 && generation > 0 && startFrame % 512 === 0);
  return {generation, lane, startFrame, frames:512, consumerCursor, status:states[status], workerToken, readMs:readMs+afterNs/1e6};
}

function admissions(p, q, sink) {
  let total = 0;
  for (let status = p.byte(); status !== 255; status = p.byte()) {
    assert(status < 6 && ++total <= 128, 'Invalid admission batch');
    const event = receipt(p, status, q.readMs);
    assert.equal(event.consumerCursor, q.consumedFrame);
    sink.admit(event);
  }
  return total;
}

function controls(p, q) {
  const cursor = p.number();
  assert.equal(cursor - q.consumedFrame, 128, 'Unsupported native callback size or rate');
  q.quietUntil = p.number();
  q.target = p.number();
  q.restart = p.number();
  q.delay = p.number();
  q.horizon = p.number();
  q.lock = p.number() || null;
  q.queued = p.number();
  q.dropped = p.number();
  q.lost = p.number();
  q.overBudget = p.number();
  q.callbackNs = p.number();
  q.present = p.mask();
  q.signal = p.mask();
  q.expected = p.mask();
  q.direct = p.mask();
  q.masterGain = p.sample();
}

function details(p, q) {
  q.coverage = new Uint8Array(73);
  for (let lane=0; lane<73; lane++) {
    if (q.present[lane >>> 5] & 1 << (lane & 31)) q.coverage[lane] = q.frames;
  }
  q.signalIntervals = [];
  let previous = -1;
  for (let lane=p.byte(); lane!==255; lane=p.byte()) {
    assert(lane < 73 && lane > previous && (q.signal[lane >>> 5] & 1 << (lane & 31)));
    q.signalIntervals.push([lane,...p.frames()]);
    previous = lane;
  }
  q.clips = p.byte() + p.byte() * 256;
  q.clipMasks = q.clips ? [p.frames(),p.frames()] : null;
  q.peak = p.sample();
}

function samples(p, q, master) {
  q.first = q.last = -1;
  q.silent = 0;
  for (let n = 0; n < 128; n++) {
    const l = p.sample(), r = p.sample();
    master[2*n] = l;
    master[2*n+1] = r;
    if (l === 0 && r === 0) q.silent++;
    else {
      if (q.first < 0) q.first = n;
      q.last = n;
    }
  }
  q.observedNs = p.number();
  assert(q.observedNs >= q.callbackNs);
  q.master = master;
}

function quantum(p, sink, state, readMs) {
  const consumedFrame = p.number(), generation = p.number(), queuedBefore = p.number();
  assert(generation >= state.generation && generation > 0, 'Native mixer generation regressed');
  assert.equal(consumedFrame, state.cursor, 'Missing native consumption interval or restarted helper');
  assert(readMs >= state.lastMs, 'Native callback time regressed');
  const q = {generation, consumedFrame, frames:128, queuedBefore, readMs};
  state.receipts += admissions(p, q, sink);
  controls(p, q);
  const updated = p.byte();
  assert(updated === 1 || (updated === 0 && state.generation === generation), 'Missing initial native gains');
  if (updated) {
    const values = new Float32Array(146);
    for (let i=0; i<values.length; i++) values[i] = p.sample();
    sink.gains({generation, consumedFrame, values, readMs});
  }
  details(p, q);
  samples(p, q, state.master);
  sink.quantum(q);
  state.generation = generation;
  state.lastMs = readMs;
  state.cursor += 128;
  state.quanta++;
}

function readJournal(path, sink, timeOrigin) {
  const clock = {timeOrigin, maxSkewMs:0, cursorFrames:128};
  const state = {cursor:0, quanta:0, receipts:0, generation:0, lastMs:-Infinity, master:new Float32Array(256)};
  const signature = consume(path, bytes => {
    const p = new Packet(bytes), kind = p.byte();
    const readMs = timestamp(p, clock);
    if (kind === 1) quantum(p, sink, state, readMs);
    else {
      assert.equal(kind, 2, 'Unknown native event type');
      const status = p.byte();
      assert.equal(status, 6);
      sink.admit(receipt(p, status, readMs));
      state.receipts++;
    }
    assert.equal(p.at, bytes.length, 'Unexpected bytes in native receipt');
  });
  assert(state.quanta > 0, 'No native consumption observations');
  const {cursor, quanta, receipts, generation, lastMs} = state;
  return {signature, clock, cursor, quanta, receipts, generation, lastMs, restarts:0};
}

function journals(base) {
  const prefix = basename(base) + '.';
  return readdirSync(dirname(base), {withFileTypes:true})
    .filter(file => file.isFile() && file.name.startsWith(prefix) && /^\d+\.bin$/.test(file.name.slice(prefix.length)))
    .map(file => join(dirname(base), file.name));
}

// All callbacks are synchronous. The master view expires on return. Run after
// collection, outside both accounting and playback. The files are private scratch.
export function readNative(base, sink, {timeOrigin}) {
  assert(Number.isFinite(timeOrigin) && timeOrigin > 0, 'Page performance.timeOrigin required');
  const paths = journals(base);
  assert.equal(paths.length, 1, 'Missing or restarted observed native service');
  const report = readJournal(paths[0], sink, timeOrigin);
  temporary.set(report, paths);
  return Object.defineProperty(report, 'paths', {value:paths.slice()});
}

export function removeNative(report) {
  const paths = temporary.get(report);
  assert(paths, 'Only remove a fully read native observation');
  temporary.delete(report);
  for (const path of paths) unlinkSync(path);
}
