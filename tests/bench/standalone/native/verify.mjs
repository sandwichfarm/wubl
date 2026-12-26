import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { engine } from '../../../../apps/desktop/bridge.cjs';
import { expandColumns } from '../capacity-columns.mjs';
import { createSink, outcomes } from '../capacity-sink.mjs';
import { readNative, removeNative } from './read.mjs';

const bit = (mask, lane) => !!(mask[lane >>> 5] & 1 << (lane & 31));

// Deliberately omit the opening block on ring 3, then submit it after expiry.
// A zero XRUN report under loading grace cannot certify the missing audio.
function schedule(audio, at) {
  const gains = new Float32Array(146).fill(1), direct = Array(73).fill(1);
  gains[144] = gains[145] = 0;
  direct[64] = 0;
  audio.send({t:'horizon', ms:40});
  audio.send({t:'quiet', until:Number.MAX_SAFE_INTEGER, reset:true});
  audio.send({t:'gains', gains, direct, master:0.5});
  const mask = direct.map((_, lane) => [0,3,64,72].includes(lane) ? 1 : 0);
  audio.send({t:'expectTracks', mask});
  const data = new Float32Array(1024);
  data.set([4,-3], 18);
  data.set([1,-1], 40);
  audio.send({t:'blk', track:0, t0:at, data});
  audio.send({t:'blk', track:0, t0:at, data:new Float32Array(1024)});
  audio.send({t:'blk', track:64, t0:at, data});
  audio.send({t:'blk', track:72, t0:at, data});
  audio.send({t:'blk', track:7, t0:at, token:7, data});
}

async function stop(audio) {
  audio.stop();
  for (let n=0; n<100; n++) {
    try { process.kill(audio.pid, 0); }
    catch (error) {
      if (error.code === 'ESRCH') return;
      throw error;
    }
    await pause(10);
  }
  assert.fail('Simulated service did not exit');
}

async function simulate(binary) {
  const done = Promise.withResolvers();
  let at, sent=false, flushed=false;
  const audio = engine(binary, true, event => {
    if (event.t === 'error') done.reject(new Error(event.message));
    if (event.t !== 'clock') return;
    audio.acknowledge();
    if (!at) {
      at = event.frame + 8192;
      schedule(audio, at);
    }
    if (!sent && event.frame >= at + 1024) {
      sent = true;
      audio.send({t:'blk', track:3, t0:at, data:new Float32Array(1024)});
    }
    if (!flushed && event.frame >= at + 3072) {
      flushed = true;
      audio.send({t:'flush'});
    }
    if (event.frame >= at + 6144) done.resolve();
  });
  const timer = setTimeout(() => done.reject(new Error('Missing native deadlines')), 5000);
  try {
    assert.equal(await audio.ready, 'simulated');
    await done.promise;
    return at;
  } finally {
    clearTimeout(timer);
    await stop(audio);
  }
}

function inspect(q) {
  assert(bit(q.expected,3) && !bit(q.present,3));
  assert.equal(q.quietUntil, Number.MAX_SAFE_INTEGER);
  assert(bit(q.signal,0) && bit(q.signal,64) && !bit(q.signal,72));
  assert(bit(q.present,72) && !bit(q.direct,64));
  assert.equal(q.masterGain, 0.5);
  assert.deepEqual([q.peak,q.clips,q.first,q.last,q.silent], [2,2,9,20,126]);
  const expected = new Float32Array(256);
  expected.set([1,-1], 18);
  expected.set([0.5,-0.5], 40);
  assert.deepEqual(q.master, expected);
  assert.deepEqual(q.clipMasks, [[512,0,0,0],[512,0,0,0]]);
  assert.deepEqual(q.signalIntervals, [[0,1049088,0,0,0],[64,1049088,0,0,0]]);
  assert.deepEqual([q.coverage[0],q.coverage[3],q.coverage[64],q.coverage[72]], [128,0,128,128]);
  assert.equal(q.delay, 0);
  assert.equal(q.lock, 40);
  assert.equal(q.target - q.consumedFrame, 2560);
}

function verify({at, signature, base}) {
  const outcomes = [];
  let opening=false, gains=false;
  const metadata = readNative(base, {
    admit({lane, status, consumerCursor, startFrame}) {
      assert.equal(startFrame, at);
      if (status === 'expired') assert(consumerCursor >= at + 512);
      else assert(consumerCursor <= at);
      outcomes.push([lane,status]);
    },
    gains({values}) { gains ||= values[0] === 1 && values[144] === 0; },
    quantum(q) {
      if (q.consumedFrame !== at) return;
      inspect(q);
      opening = true;
    },
  }, {timeOrigin:performance.timeOrigin});
  assert.equal(metadata.signature, signature);
  assert(opening && gains);
  assert.equal(metadata.generation, 2);
  assert.deepEqual(outcomes, [[0,'accepted'],[0,'duplicate'],[64,'accepted'],[72,'accepted'],[7,'stale'],[3,'expired']]);
  assert(metadata.clock.maxSkewMs >= 0);
  removeNative(metadata);
  return { signature, outcomes, gains, opening, generation:metadata.generation, quanta:metadata.quanta };
}

function malformed(paths, base) {
  const options = {timeOrigin:performance.timeOrigin};
  const sink = {admit() {}, gains() {}, quantum() {}};
  const read = () => readNative(base, sink, options);
  const bytes = readFileSync(paths[0]);
  const restarted = base + '.0.bin';
  writeFileSync(restarted, bytes);
  assert.throws(read, /Missing or restarted/);
  rmSync(restarted);
  writeFileSync(paths[0], bytes.subarray(0, -1));
  assert.throws(read, /Truncated/);
  writeFileSync(paths[0], Buffer.concat([bytes, Buffer.from('FULL')]));
  assert.throws(read, /overflowing/);
  bytes.writeUInt32LE(1, 72 + 37);
  writeFileSync(paths[0], bytes);
  assert.throws(read, /observer queue exhausted/);
  bytes.writeUInt32LE(0, 72 + 37);
  bytes.writeUInt32LE(128, 72 + 45);
  writeFileSync(paths[0], bytes);
  assert.throws(read, /Missing native consumption/);
}

// Exercise the exact reducer used for real captures. The synthetic window ends
// two quanta early, so missing observations must stay distinct from silence.
function checkReduction(base) {
  const graph = {firstFrame:0, length:2, roster:[{lane:0}]};
  const sink = createSink({graph, native:true});
  const receipt = readNative(base, sink, {timeOrigin:performance.timeOrigin});
  const result = sink.result();
  const columns = expandColumns(result.columns);
  assert.equal(receipt.receipts, 6);
  assert.deepEqual([result.quanta,result.master.frames,result.master.badSamples], [6,768,0]);
  assert.deepEqual(result.repeated, [[1,0,1,outcomes.indexOf('replaced'),128]]);
  assert.deepEqual([...columns.margin], [-128,384]);
  assert.deepEqual([...columns.generation], [1,1,1,1,1,2,0,0]);
  assert.deepEqual([...columns.silent], [128,0,0,0,0,128,0,0]);
  assert.deepEqual([...columns.peak], [0,0.25,0.25,0.25,0.25,0,0,0]);
  assert(columns.observedNs.every((ns, i) => ns >= columns.callbackNs[i]));
  assert.equal(columns.readMs[result.quanta - 1], receipt.lastMs);
}

function exercise(stage, base, signature) {
  const env = {...process.env, FLOW_NATIVE_OBSERVER:base, WUBL_OBS_SOURCE:signature, CARGO_TARGET_DIR:join(stage,'..','target')};
  const args = ['test','--release','--offline','--locked','--bin','wubl-audio','mixer::consumption::tests::'];
  execFileSync('cargo', args, {cwd:join(stage,'source','apps','desktop','audio'),env,stdio:'inherit'});
  const admissions = [], signal = [];
  const report = readNative(base, {
    admit({startFrame, consumerCursor, status}) { admissions.push([status,startFrame-consumerCursor]); },
    gains({values}) { assert.equal(values[0], 1); },
    quantum(q) {
      assert(bit(q.expected, 0));
      signal.push(q.coverage[0]);
      assert.equal(q.silent, q.coverage[0] ? 0 : 128);
      assert.equal(q.clipMasks, null);
      assert.deepEqual(q.signalIntervals, []);
      assert(q.master.every(value => value === (q.coverage[0] ? 0.25 : 0)));
    },
  }, {timeOrigin:performance.timeOrigin});
  assert.equal(report.signature, signature);
  assert.deepEqual(signal, [0,128,128,128,128,0]);
  assert.deepEqual(admissions, [
    ['accepted',-128], ['accepted',384], ['replaced',384], ['invalid',32640],
    ['stale',384], ['overflow',1280],
  ]);
  checkReduction(base);
  malformed(report.paths, base);
  removeNative(report);
  assert.throws(() => removeNative(report), /fully read/);
  return {signal, admissions, malformedRejected:true};
}

const stage = resolve(process.argv[2]);
const manifest = JSON.parse(readFileSync(join(stage, 'manifest.json'), 'utf8'));
const binary = join(stage, manifest.binary);
assert.equal(createHash('sha256').update(readFileSync(binary)).digest('hex'), manifest.sha256);
const scratch = mkdtempSync(join(stage, 'capture-'));
try {
  const base = process.env.FLOW_NATIVE_OBSERVER = join(scratch, 'native');
  const at = await simulate(binary);
  const control = verify({at, signature:manifest.signature, base});
  control.binaryHash = manifest.sha256;
  control.fixture = exercise(stage, base, manifest.signature);
  writeFileSync(join(stage, 'verified.json'), JSON.stringify(control,null,2) + '\n');
} finally { rmSync(scratch, {recursive:true,force:true}); }
