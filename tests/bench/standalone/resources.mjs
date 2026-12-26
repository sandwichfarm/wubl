import assert from 'node:assert/strict';
import { readProcess } from './process-report.mjs';

export function processEvidence(dir, target, version) {
  const { host, runtime, windows, terminal, flags, version:format } = readProcess(dir);
  assert.equal(format,2,'A calibrated native main-thread receipt is required');
  assert.equal(host, target === 'desktop' ? 'desktop' : 'web', 'Process host changed');
  assert.equal(runtime, version, 'Process runtime changed');
  assert.ok(Object.keys(windows).length, 'No process intervals');
  assert.ok(Array.isArray(flags) && flags.length, 'No effective runtime flags');
  return { windows, terminal, flags };
}

// A missing launch or exit cannot turn a survivor sample into total CPU.
// Resource coverage and audio validity stay separate in the report.
export function accounting(dir, target, version) {
  try {
    const { windows, terminal, flags } = processEvidence(dir, target, version);
    assert.equal(terminal?.ok, true, 'Missing terminal process receipt ' + (terminal?.reasons ?? []).join(', '));
    return { windows, flags };
  } catch (error) {
    return { issue:String(error.message).replaceAll(dir,'<session>').slice(0, 400), windows:{} };
  }
}

function memoryValues(w) {
  const valid = w?.memoryQualified === true;
  return {
    physicalMiB:valid ? w.physicalMiB?.mean : null,
    physicalPeakMiB:valid ? w.physicalMiB?.peak : null,
    rssMiB:valid ? w.rssMiB?.mean : null,
    rssPeakMiB:valid ? w.rssMiB?.peak : null,
  };
}

function windowValues(w, seconds) {
  const valid = w?.timingQualified === true && w.wallMs > 0;
  const total = valid && w.reconciled === true;
  const strict = valid && w.strict === true;
  const main = valid && w.mainQualified === true;
  const perSecond = (ms, span) => Number.isFinite(ms) && span > 0 ? ms / span : null;
  const value = {
    totalCpuMs:total ? w.cpuMs : null,
    strictCpuMs:strict ? w.strictCpuMs : null,
    mainMs:main ? w.mainMs : null,
    rendererMs:strict ? w.rendererMs : null,
    workerCpuMs:strict ? w.workerCpuMs : null,
    wallMs:valid ? w.wallMs : null,
    ...memoryValues(valid ? w : null),
  };
  return {
    ...value,
    cpuPerAudioSec:perSecond(value.totalCpuMs, seconds),
    strictPerAudioSec:perSecond(value.strictCpuMs, seconds),
    mainPerAudioSec:perSecond(value.mainMs, seconds),
    totalCpuPct:perSecond(value.totalCpuMs, value.wallMs / 100),
    mainMsPerSec:perSecond(value.mainMs, value.wallMs / 1000),
  };
}

export function resources({ windows }, steady, seconds) {
  const primary = windowValues(windows[steady], seconds);
  for (const name of ['startup','drain','full','settled']) {
    const w = windows[name];
    if (!w) continue;
    const { totalCpuMs, mainMs, totalCpuPct, physicalPeakMiB, rssPeakMiB } = windowValues(w);
    const fields = { totalCpuMs, mainMs, totalCpuPct, physicalPeakMiB, rssPeakMiB };
    for (const [k,v] of Object.entries(fields)) primary[name + k[0].toUpperCase() + k.slice(1)] = v;
  }
  return primary;
}
