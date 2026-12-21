/** Only the two vocoder tracks and the return and master paths need the host in this fixture. */
export function pathChecks(requested, probe, runtime, setup) {
  const {route, expectedReplies:scheduled, sinkStageRequests} = probe;
  const checks=[];
  if (requested.runtimeWorker) checks.push({name:'requested Kehto worker active',ok:runtime==='worker',detail:{runtime}});
  if (requested.sinkWorker) {
    const host = new Set(setup.vocoders.map(v => v.track));
    const stages = setup.loaded.filter(d => Number.isInteger(d.track) && d.track >= 0 &&
      d.track < setup.trackCount && !host.has(d.track)).length;
    checks.push({name:'requested sink worker processed chains',
      ok:Number.isSafeInteger(scheduled) && scheduled>0 && stages>0 && sinkStageRequests === stages*scheduled &&
        Number.isSafeInteger(route?.sinkBlocks) && route.sinkBlocks>=scheduled && route.sinkErrors===0 && route.sinkWorkerFailures===0,
      detail:{scheduled,stages,sinkStageRequests,route}});
  }
  return checks;
}

/** Hashes cover the same project immediately before, between and after the renders. */
export function matchingExports(first, second, hashes) {
  return hashes.length===3 && hashes.every(h=>typeof h==='string' && /^[a-f0-9]{64}$/i.test(h) && h===hashes[0]) &&
    typeof first?.sha==='string' && /^[a-f0-9]{64}$/i.test(first.sha) && first.sha===second?.sha;
}

// Sampling alone can miss a stop in the last quarter-second before drain.
// Read the engine's active list at the end and match every original slot by id.
export function streamingThroughout(loaded, samples, final) {
  if (!loaded?.length || !samples?.length || final?.length !== loaded.length) return false;
  const byId = new Map(loaded.map(item=>[item.id,item]));
  if (byId.size !== loaded.length || !samples.every(({statuses}) =>
    statuses?.streaming === loaded.length && Object.keys(statuses).length === 1)) return false;
  for (const { id, kind, slot, track, status } of final) {
    const expected = byId.get(id);
    if (!id || !expected || status !== 'streaming' || expected.status !== 'streaming' ||
        kind !== expected.kind || slot !== expected.slot || track !== expected.track) return false;
    byId.delete(id);
  }
  return byId.size === 0;
}
