// Test-only synthetic records for the diagnostic reducer and operator archive.
import { verdict } from './compare.mjs';
import { profiling, unmodified } from './plan.mjs';
import { checkProbe, probePcm } from './studio.mjs';

const hash = '1'.repeat(64);

function memory(spec) {
  const processes = { rows:[{ id:'p1', role:'GPU' }], reused:0 };
  const labels = { ioaccelerator:{ nonpurgeable_size:15, resident_size:11 }, iosurface:{ nonpurgeable_size:21 } };
  const window = {
    strict:true, reconciled:true, mainQualified:true, timingQualified:true, wallMs:34000, skewMs:1,
    cpuMs:42000, strictCpuMs:42000, mainMs:18000, rendererMs:20000, memoryQualified:true,
    physicalMiB:{ peak:123, mean:105 }, rssMiB:{ peak:230, mean:140 },
    roleMemoryMiB:{ gpu:{ physical:{ end:90,peak:100 } } },
  };
  const observation = {
    cleanFromStart:true, coverageComplete:true, pcm:{ matched:true, sha256:hash },
    placement:{ qualified:true }, consumedFrames:1632000,
  };
  const trace = { complete:true, memoryDump:true, counters:{ p1:labels }, gcDurationMs:{ p99:2 } };
  return {
    graph:{ semanticLayoutHash:hash, workers:[] }, accounting:{ terminal:true, window },
    result:{ observedStreaming:true, peak:0.3, observedFrames:1632000, xruns:0, lost:0, skipped:0 },
    records:Array.from({ length:5 }, (_,i) => ({
      processes, atMs:i*8500, requestMs:i*8500, audio:{ horizon:40, reduced:0, adaptive:false, frame:i*408000 },
    })),
    ...(!unmodified(spec) && { observation }),
    ...(spec.series === 'memory' && { afterDump:processes, trace, allocations:{ bytes:100 } }),
  };
}

function probe(spec) {
  const limited = spec.block.startsWith('restricted-');
  const task = spec.block.split('-')[0];
  const blocks = limited ? 32 : 375;
  const directFirst = spec.round % 2 !== 0;
  const order = spec.series === 'dsp' ? [directFirst,!directFirst] : [false];
  const projected = 'IW'.includes(spec.arm) && spec.series !== 'packed';
  const transport = 'AB'.includes(spec.arm) ? 'inc' : 'flow';
  return {
    task, blocks, warm:limited ? 4 : 32, directFirst,
    allReadyMs:10, artifact:{ sha256:hash }, clockStepMs:0.1, probeHost:{ sha256:hash },
    driverHash:hash, kernel:hash,
    mounts:Array.from({length:spec.count},() => ({ transport,hash,mountedMs:1,helloMs:3,initMs:5 })),
    observations:order.map(direct => ({
      direct, pcm:probePcm[task], elapsedMs:blocks, frames:512*blocks*spec.count,
      batchMs:Array(blocks).fill(1), receiptMs:Array(blocks).fill(0.9),
      detached:Array(spec.count).fill(projected && !direct ? blocks : 0),
    })),
  };
}

function workload(spec) {
  if (spec.series === 'launch') {
    const landing = { semanticLayoutHash:hash, landingMs:20, readyFromNavigationMs:5, mountMs:10, settledMountMs:610 };
    return { cold:landing, warm:{ ...landing } };
  }
  if (spec.series === 'planner') {
    const times = { baseline:[8,3,7,9,5,4], feature:[2,7,4,3,9,1] };
    const traces = [[16,1,0],[16,512,2048],[2048,1,0]].map(([notes,regions,points]) => ({
      ...times, setupMs:times, tracks:64, blocks:1000, wasmPlans:1000, sha:hash, notes,regions,points,
    }));
    return { traces, driver:'node', sampleRate:48000, blockFrames:512 };
  }
  return profiling(spec) ? memory(spec) : probe(spec);
}

export function syntheticDiagnostic(spec, overrides = {}) {
  const row = {
    ...spec, trial:spec.round, version:'test', revision:spec.arm, stage:'complete',
    driver:'muted-web', channel:'chromium', pageErrors:0, accounting:{ terminal:true },
    ...workload(spec), ...overrides,
  };
  if (row.observations) checkProbe(row);
  return Object.assign(row,verdict(row));
}
