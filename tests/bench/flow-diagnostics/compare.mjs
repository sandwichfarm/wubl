// Compare paired costs only. A positive delta is an observed increase. No two-round series establishes a win.
import { distribution } from './plan.mjs';

function gpuCosts(row) {
  const procs = row.records.at(-1).processes;
  const gpu = procs.rows.filter(p => /^gpu$/i.test(p.role));
  if (procs.issues.length || gpu.length !== 1) return {};
  const history = [...row.records.map(r => r.processes), row.afterDump];
  if (!history.every(s => s.rows.some(p => p.id === gpu[0].id && /^gpu$/i.test(p.role)))) return {};
  const labels = row.trace?.complete && row.trace?.memoryDump ? row.trace.counters?.[gpu[0].id] : null;
  const bytes = (group, field) => labels?.[group]?.[field] ?? null;
  return {
    gpuProcessFootprint:gpu[0].physical,
    gpuAllocator:bytes('gpu', 'size'),
    ioAcceleratorNonpurgeable:bytes('ioaccelerator', 'nonpurgeable_size'),
    ioAcceleratorPurgeable:bytes('ioaccelerator', 'purgeable_size'),
    ioAcceleratorResident:bytes('ioaccelerator', 'resident_size'),
    ioAcceleratorVirtual:bytes('ioaccelerator', 'virtual_size'),
    ioSurfaceNonpurgeable:bytes('iosurface', 'nonpurgeable_size'),
  };
}

function memoryCosts(row) {
  function peak(field) {
    const values = row.records.map(r => r.processes[field]);
    return values.every(Number.isFinite) ? Math.max(...values) : null;
  }
  return {
    cpuPct:row.result.processes?.pct, mainThreadPct:row.result.mainThreadPct,
    peakRSS:peak('rss'), peakFootprint:peak('physical'), allocation:row.allocations?.bytes ?? null,
    observedGCP99:row.trace?.complete ? row.trace.gcDurationMs?.p99 ?? null : null,
    ...gpuCosts(row),
    xruns:row.result.xruns, lost:row.result.lost, skipped:row.result.skipped,
  };
}

function launchCosts({ cold, warm }) {
  return {
    coldLandingMs:cold.landingMs, coldNavigationReadyMs:cold.readyFromNavigationMs, coldMountMs:cold.mountMs,
    warmNavigationReadyMs:warm.readyFromNavigationMs, warmMountMs:warm.mountMs,
  };
}

function probeCosts(obs) {
  return { elapsedMs:obs.elapsedMs, p50:obs.latencyMs.p50, p95:obs.latencyMs.p95,
    p99:obs.latencyMs.p99, max:obs.latencyMs.max };
}

function view(row, id, proof, costs) {
  return {
    series:row.series, round:row.round, id, proof, version:row.version, costs,
    issues:row.pageErrors ? ['page error'] : [],
  };
}

function probes(row) {
  return row.observations.map(obs => {
    const costs = probeCosts(obs);
    if (row.series !== 'dsp') costs.allReadyMs = row.allReadyMs;
    const result = view(row, obs.direct ? 'direct' : row.arm, obs.pcm, costs);
    if (row.kernel) result.proof += '/' + row.kernel;
    return result;
  });
}

export function evidence(row) {
  if (row.status !== 'ok') return [];
  if (row.series === 'planner') {
    return row.traces.map(t => ({
      series:row.series, sha:t.sha, notes:t.notes, regions:t.regions, points:t.points,
      baselineMs:distribution(t.baseline), featureMs:distribution(t.feature),
      deltaMs:t.feature.map((x, i) => x-t.baseline[i]),
    }));
  }
  if (row.series === 'launch') return [view(row, row.arm, row.cold.semanticLayoutHash, launchCosts(row))];
  if (row.series !== 'memory') return probes(row);
  const output = view(row, row.arm, row.graph.semanticLayoutHash, memoryCosts(row));
  if (!row.result.processes?.complete) output.issues.push('unstable process set');
  if (!row.result.observedStreaming || !(row.result.peak > 0)) output.issues.push('unverified audio');
  if (!row.trace?.complete) output.issues.push('incomplete trace');
  return [output];
}

export function pairedCosts(views) {
  const pairs = [];
  for (const candidate of views) {
    if (candidate.series === 'planner') continue;
    const controls = ({ dsp:['direct'], restricted:['D'] })[candidate.series] ?? ['A','C'];
    for (const id of controls) {
      if (id === candidate.id || candidate.id === 'A') continue;
      const base = views.find(v => v.series === candidate.series && v.round === candidate.round && v.id === id);
      const comparable = base && candidate.proof === base.proof && candidate.version === base.version;
      const delta = {}, increased = [];
      for (const [key,x] of Object.entries(candidate.costs)) {
        const y = base?.costs[key];
        delta[key] = comparable && Number.isFinite(x) && Number.isFinite(y) ? x-y : null;
        if (delta[key] > 0) increased.push(key);
      }
      pairs.push({
        series:candidate.series, round:candidate.round, control:id, candidate:candidate.id,
        comparable:!!comparable, delta, increased,
      });
    }
  }
  return pairs;
}
