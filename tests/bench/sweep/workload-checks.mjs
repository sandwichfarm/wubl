/** Validate requested routing using observed completions, not experiment labels. */
export function pathChecks(requested, route, runtime, scheduled) {
  const checks=[];
  if(requested.runtimeWorker) checks.push({name:'requested Kehto worker active',ok:runtime==='worker',detail:{runtime}});
  if(requested.sinkWorker) checks.push({name:'requested sink worker processed chains',
    ok:Number.isFinite(scheduled) && scheduled>0 && Number.isFinite(route?.sinkBlocks) && route.sinkBlocks>=scheduled && route.sinkErrors===0 && route.sinkWorkerFailures===0,detail:{scheduled,route}});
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
