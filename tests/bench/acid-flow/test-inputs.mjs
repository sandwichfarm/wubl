// Test-only synthetic receipts. The live sample is the archived deterministic
// vector. No benchmark or product entrypoint imports this module.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { acidSchedule } from '../standalone/order.mjs';
import { artifactArm } from '../standalone/plan.mjs';
import { sampleDigest } from '../sweep/sink-note.mjs';
import { acidPcmSha256, config, counts, launchOptions, pairs, reference, referencePcm } from './fixture.mjs';
import { timings } from './workbench.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');

export function syntheticAcid(builds) {
  const metadata = { builds:{} };
  const parity = { peak:.2, maxError:0, different:0, samples:384000, pcmSha256:acidPcmSha256 };
  for (const id of ['A','D','I']) {
    const artifacts = { acid:{ sha256:hash(id + 'acid') } };
    if (id !== 'A') artifacts['acid-wasm'] = { sha256:hash(id + 'acid-wasm') };
    metadata.builds[id] = { revision:builds[id].revision, buildHash:builds[id].browser.buildHash,
      scoreHash:reference.scoreHash, reference, config, counts, pairs,
      host:{ chromium:'test', clockStepMs:.1, sink:'none', driver:'AudioWorklet', launchOptions }, artifacts, parity };
  }
  const rows = acidSchedule().map(job => {
    const { arm, pair, count, projection } = job, build = metadata.builds[artifactArm(arm)];
    const artifactHash = build.artifacts[job.kind].sha256;
    const pin = arm === 'A' ? null : { protocol:'flow', hash:artifactHash, projection };
    const placements = Array.from({ length:count }, (_, index) => ({
      id:'acid-' + index, kind:'acid', pin, mounted:pin, encoding:'f32', artifactHash,
    }));
    const scale = arm === 'A' ? 2 : 1;
    const semanticLayoutHash = hash('semantic-' + count);
    return {
      ...job, placements, status:'ok', stage:'complete', buildHash:build.buildHash, version:build.host.chromium,
      processPath:['acid',count,pair,arm].join('-') + '/process.json',
      pcmSha256:referencePcm(count), semanticLayoutHash, layoutHash:pin ? hash(arm + count) : semanticLayoutHash,
      outputRate:48000, outputChannels:2, ...timings({ readyMs:scale, rounds:Array(375).fill(scale) }),
      firstExportMs:scale * 310, exportMs:scale * 260, exportPeak:.2, exportFrames:192000,
      liveMs:4000, liveFrames:192000, liveXruns:0, peaks:Array(count).fill(.25),
      blocks:Array(count).fill(375), minBlocks:375, masked:false, healthEvents:0, leadFrames:2432,
      routing:{ lostBlocks:0, skippedBlocks:0, sinkErrors:0, sinkWorkerFailures:0 },
    };
  });
  return { metadata, rows };
}

export function syntheticExport(ms = 100) {
  return {
    sha:'28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772',
    pcmSha256:'5038f6d367b14369b6f5460e0e7f55c08d79c3495fe1ab360e7b446759c0b7d8',
    complete:true, frames:839225, requestedFrames:839225,
    bytes:3356944, samples:1678450, bits:16, channels:2, rate:48000, clipped:0, peak:4126, rms:2330,
    productMs:ms, elapsedMs:ms + 9, bytesMs:2, digestMs:3, scanMs:4, pcmDigestMs:3,
  };
}

function syntheticNote(index, options) {
  const {native,lock,horizon} = options;
  const at = 15000+index*400, frame = at*48;
  const pressFrame = frame+2560, onset = pressFrame+22;
  const note = {
    startFrame:pressFrame-3072, frames:14400, pressFrame, releaseFrame:pressFrame+3584, valid:true, issue:null,
    onset, prePeak:0, heldPeak:.25, tailPeak:0, tailFrames:512, leadPeak:0, heldEndPeak:.125, peak:.25,
  };
  const timestamp = t => ({running:true, sampleRate:48000, contextNow:t/1000,
    contextTime:(t-32)/1000, performanceTime:t-1});
  const readMs = at+2560/48;
  const outputMs = native ? readMs+22/48-at : (onset-timestamp(at).contextTime*48000)/48+at-1-at;
  return {
    note, onset, frame, at, releaseAt:at+80, clockAgeMs:1, releaseClock:native ? at+79 : null,
    lock, horizon, releaseHorizon:horizon, leadFrames:horizon*48+512,
    timestamp:native ? null : timestamp(at), releaseTimestamp:native ? null : timestamp(at+80),
    engineMs:(onset-frame)/48, outputMs, outputStatus:'observed', nativeDelay:native ? 0 : null,
    master:{ note:{...note}, generation:1, quantumFrame:pressFrame, delay:native ? 0 : null,
      readMs, covered:14400, faults:0, gain:Math.fround(10**(-36/20)) },
  };
}

let inputVector;
function archivedInput() {
  if (!inputVector) {
    const file = new URL('../../../docs/performance/rust/runs/port-onset.jsonl.gz', import.meta.url);
    inputVector = JSON.parse(gunzipSync(readFileSync(file)).toString().split('\n',1)[0]).sample;
  }
  return inputVector.slice();
}

export function syntheticInput(horizon='lock',target='web',skewBoundMs=1) {
  const native = target === 'desktop', lock = horizon === 'lock' ? 40 : null;
  const h = lock ?? 20, lead = native ? Math.ceil((h*48+512)/512)*512 : h*48+512;
  const phase = () => ({
    clocks:16, mismatches:0, minLead:lead, maxLead:lead, minHorizon:h, maxHorizon:h,
    counters:{at:48000,until:32000,depth:0,maskedClocks:0,quietCommands:0},
  });
  const sample = archivedInput();
  return {
    horizon,target, sample, sampleNegativeZero:[], sampleSha256:sampleDigest(sample), inputSkewBoundMs:skewBoundMs,
    clockProof:{ native,lock,complete:true,phases:{startup:phase(),steady:phase(),drain:phase()} },
    results:Array.from({length:12},(_,i) => syntheticNote(i,{native,lock,horizon:h})),
    outputStatus:{observed:12,unavailable:0,source:native ? 'native-callback' : 'web-output-timestamp'},
    offline:[100,80].map(ms => ({
      ms,bytes:1920044,sha:'bb3500d03bd40a538bd36ab7ac54916218321339eb3caee718797928fc05593c',
    })),
  };
}
