// Cost deltas are candidate minus control. Diagnostic series cannot establish
// application wins, and observer controls have no delivered-work denominator.
import { distribution, profiling, schedule, unmodified } from './plan.mjs';

function gpuCosts(row) {
  const procs = row.records.at(-1).processes;
  const gpu = procs.rows.filter(p => /^gpu$/i.test(p.role));
  if (gpu.length !== 1 || !row.afterDump) return {};
  const history = [...row.records.map(r => r.processes), row.afterDump];
  if (!history.every(s => !s.reused && s.rows.filter(p => /^gpu$/i.test(p.role)).length === 1 &&
      s.rows.some(p => p.id === gpu[0].id && /^gpu$/i.test(p.role)))) return {};
  const labels = row.trace?.complete && row.trace?.memoryDump ? row.trace.counters?.[gpu[0].id] : null;
  const bytes = (group, field) => labels?.[group]?.[field] ?? null;
  return {
    gpuAllocator:bytes('gpu', 'size'),
    ioAcceleratorNonpurgeable:bytes('ioaccelerator', 'nonpurgeable_size'),
    ioAcceleratorPurgeable:bytes('ioaccelerator', 'purgeable_size'),
    ioAcceleratorResident:bytes('ioaccelerator', 'resident_size'),
    ioAcceleratorVirtual:bytes('ioaccelerator', 'virtual_size'),
    ioSurfaceNonpurgeable:bytes('iosurface', 'nonpurgeable_size'),
  };
}

function cpuCosts(window) {
  const pct = (key, valid) => valid && Number.isFinite(window[key]) ? 100*window[key]/window.wallMs : null;
  return {
    cpuPct:pct('cpuMs', window?.reconciled), strictCpuPct:pct('strictCpuMs', window?.strict),
    mainThreadPct:pct('mainMs', window?.mainQualified), rendererPct:pct('rendererMs', window?.strict),
  };
}

function footprints(window) {
  const { rssMiB, physicalMiB, roleMemoryMiB } = window?.memoryQualified ? window : {};
  const gpu = roleMemoryMiB?.gpu?.physical;
  return {
    peakRSSMiB:rssMiB?.peak ?? null, meanRSSMiB:rssMiB?.mean ?? null,
    peakFootprintMiB:physicalMiB?.peak ?? null, meanFootprintMiB:physicalMiB?.mean ?? null,
    gpuFootprintMiB:gpu?.end ?? null, peakGpuFootprintMiB:gpu?.peak ?? null,
  };
}

function memoryCosts(row) {
  const window = row.accounting?.window;
  const timed = row.accounting?.terminal && window?.timingQualified &&
    Math.abs(window.wallMs-34000) <= window.skewMs + 512/48;
  const matched = timed ? window : null;
  return {
    ...cpuCosts(matched), ...footprints(matched),
    allocation:row.allocations?.bytes ?? null,
    observedGCP99:row.trace?.complete ? row.trace.gcDurationMs?.p99 ?? null : null,
    ...gpuCosts(row),
    xruns:row.result.xruns, lost:row.result.lost, skipped:row.result.skipped,
  };
}

function launchCosts({ cold, warm }) {
  return {
    coldLandingMs:cold.landingMs, coldNavigationReadyMs:cold.readyFromNavigationMs, coldMountMs:cold.mountMs,
    warmNavigationReadyMs:warm.readyFromNavigationMs, warmMountMs:warm.mountMs,
    coldSettledMs:cold.settledMountMs, warmSettledMs:warm.settledMountMs,
  };
}

function probeCosts(obs) {
  return {
    elapsedMs:obs.elapsedMs, p50:obs.latencyMs.p50, p95:obs.latencyMs.p95,
    p99:obs.latencyMs.p99, max:obs.latencyMs.max,
    receiptP50:obs.receiptLatencyMs.p50, receiptP95:obs.receiptLatencyMs.p95,
    receiptP99:obs.receiptLatencyMs.p99, receiptMax:obs.receiptLatencyMs.max,
  };
}

function label(spec, direct = false) {
  const { arm, series, round, count } = spec;
  const group = spec.block.slice(0, spec.block.lastIndexOf('-'));
  const suffix = direct ? '-direct' : series === group ? '' : '-' + series;
  return { series:group, arm, id:arm+suffix, count, round };
}

function view(row, direct, proof, costs) {
  return {
    ...label(row,direct), proof, version:row.version, revision:row.revision, buildHash:row.buildHash,
    artifact:row.artifact?.sha256, variant:row.distVariant, issues:row.issues ?? [],
    clockStepMs:row.clockStepMs, costs,
  };
}

// The uninjected controls have no consumption ledger. Reject a stalled or
// coarsely observed clock even for this limited fixed-duration comparison.
function paced(records) {
  if (records.length !== 5) return false;
  return records.every((point,i) => {
    const gap = point.atMs-point.requestMs;
    if (!(gap >= 0 && gap <= 25)) return false;
    if (!i) return true;
    const previous = records[i-1];
    const budget = 512 + 48*(gap + previous.atMs - previous.requestMs);
    const elapsed = point.atMs - previous.atMs;
    const frames = point.audio.frame - previous.audio.frame;
    return elapsed > 0 && Math.abs(frames-48*elapsed) <= budget;
  });
}

function playbackIssues(row) {
  const r = row.result, issues = [];
  if (!r.observedStreaming || !(r.peak > 0) || !(r.observedFrames > 0)) issues.push('unverified audio');
  if (r.xruns !== 0 || r.lost !== 0 || r.skipped !== 0) issues.push('unhealthy playback');
  if (row.records.some(({audio}) => audio.horizon !== 40 || audio.reduced !== 0 || audio.adaptive !== false)) {
    issues.push('changed playback policy');
  }
  if (unmodified(row)) {
    if (!paced(row.records)) issues.push('unverified playback clock');
    return issues;
  }
  const o = row.observation;
  if (!o?.coverageComplete || !o.cleanFromStart || !o.pcm?.matched || !o.placement?.qualified ||
      o.consumedFrames !== 34*48000) issues.push('incomplete graph evidence');
  return issues;
}

function instrumentGaps(row) {
  const gaps = [];
  if (!row.accounting?.terminal) gaps.push('unverified exit');
  if (profiling(row) && memoryCosts(row).cpuPct === null) gaps.push('missing process coverage');
  if (row.probeHost && !(row.clockStepMs > 0)) gaps.push('missing timer precision');
  if (row.series === 'memory') {
    if (!row.trace?.complete) gaps.push('incomplete trace');
    if (!row.trace?.memoryDump || !row.trace.counters) gaps.push('missing allocator dump');
    if (!row.trace?.gcDurationMs || !row.allocations) gaps.push('missing GC or allocation sample');
  }
  return gaps;
}

export function verdict(row) {
  if (row.series === 'planner') return { status:'ok' };
  const issues = profiling(row) ? playbackIssues(row) : [];
  if (row.pageErrors) issues.push('Studio page error');
  const gaps = instrumentGaps(row);
  const status = issues.length ? 'failed' : gaps.length ? 'partial' : 'ok';
  return { status, issues, gaps, reason:issues[0] ?? gaps[0] };
}

export function evidence(row) {
  if (row.status !== 'ok' && row.status !== 'partial') return [];
  if (row.series === 'planner') {
    return row.traces.map(t => ({
      series:row.series, sha:t.sha, notes:t.notes, regions:t.regions, points:t.points,
      baselineMs:distribution(t.baseline), featureMs:distribution(t.feature),
      deltaMs:t.feature.map((x, i) => x-t.baseline[i]),
    }));
  }
  if (row.series === 'launch') return [view(row, false, row.cold.semanticLayoutHash, launchCosts(row))];
  if (profiling(row)) {
    const item = view(row, false, row.graph.semanticLayoutHash, memoryCosts(row));
    item.placement = JSON.stringify(row.graph.workers);
    item.pcm = row.observation?.pcm?.sha256;
    return [item];
  }
  return row.observations.map(obs => {
    const costs = probeCosts(obs);
    if (row.series !== 'dsp') costs.allReadyMs = row.allReadyMs;
    const proof = [obs.pcm, row.kernel ?? row.task, row.driverHash].join('/');
    return view(row, obs.direct, proof, costs);
  });
}

function controls({ series, id, arm }) {
  if (series === 'dsp') return id === arm ? [arm+'-direct'] : [];
  if (series === 'restricted') {
    return ({ E:['E-pinned','D'], W:['W-pinned','I','E'], I:['D'], 'W-pinned':['E-pinned'] })[id] ?? [];
  }
  if (id !== arm) {
    if (id.endsWith('-plain')) return [arm+'-boundary'];
    if (id.endsWith('-observed')) return [arm+'-plain'];
    return [];
  }
  const ids = arm === 'A' ? [] : ['A'];
  ids.push(...({ C:['B'], D:['C'], I:['C','D'], E:['D'], F:['D','E'], W:['E','I'], M:['F','I','W'] })[arm] ?? []);
  if (series === 'memory' && 'AI'.includes(arm)) ids.push(arm+'-observed');
  if (series === 'transport' && arm === 'I') ids.push('I-packed');
  return ids;
}

function mismatch(base, candidate) {
  if (!base || !candidate) return 'missing or failed observation';
  if (base.issues.length || candidate.issues.length) return 'unqualified observation';
  if (!base.version || candidate.version !== base.version) return 'different runtime';
  if (!base.proof || candidate.proof !== base.proof) return 'different score or PCM';
  if (base.pcm && candidate.pcm && base.pcm !== candidate.pcm) return 'different startup PCM';
  if (candidate.arm !== base.arm) return null;
  if (base.placement !== candidate.placement) return 'different processor placement';
  if (base.artifact !== candidate.artifact || base.revision !== candidate.revision) return 'different artifact';
  if (base.variant === candidate.variant && base.buildHash !== candidate.buildHash) return 'different build';
  return null;
}

function contrast(spec, control, views) {
  const { series, round, count, id } = label(spec);
  const match = name => views.find(v => v.series === series && v.round === round && v.count === count && v.id === name);
  const candidate = match(id), base = match(control);
  const reason = mismatch(base, candidate);
  const delta = {}, increased = [], unresolved = [];
  const step = Math.max(base?.clockStepMs,candidate?.clockStepMs);
  const latency = ['transport','dsp','restricted'].includes(series);
  for (const [key,x] of Object.entries(candidate?.costs ?? {})) {
    const y = base?.costs[key];
    delta[key] = !reason && Number.isFinite(x) && Number.isFinite(y) ? x-y : null;
    if (delta[key] > 0) increased.push(key);
    if (latency && (!(step > 0) || Math.abs(delta[key]) <= step)) unresolved.push(key);
  }
  return {
    series, round, count, control, candidate:id, comparable:!reason, reason, delta, increased, unresolved,
    scope:series === 'memory' && control.includes('-') ? 'observer' : 'diagnostic',
  };
}

export function pairedCosts(views, plan = schedule()) {
  return plan.filter(s => s.series !== 'planner')
    .flatMap(spec => controls(label(spec)).map(id => contrast(spec,id,views)));
}
