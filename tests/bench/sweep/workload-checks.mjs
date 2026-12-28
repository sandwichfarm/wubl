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

// Frozen INC and NAP-FLOW each produced these exact bytes on both hosts.
// Comparing only to a second export would accept repeatably missing tracks.
export function validMatrixExport(render) {
  if (render?.complete !== true || render.frames !== 839225 || render.requestedFrames !== render.frames ||
      render.samples !== render.frames * 2 || render.bytes !== 44 + render.frames * 4 ||
      render.sha !== '28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772' ||
      render.pcmSha256 !== '5038f6d367b14369b6f5460e0e7f55c08d79c3495fe1ab360e7b446759c0b7d8') return false;
  const { productMs, bytesMs, digestMs, scanMs, elapsedMs, pcmDigestMs } = render;
  return productMs > 0 && [productMs, bytesMs, digestMs, scanMs, elapsedMs, pcmDigestMs].every(ms => Number.isFinite(ms) && ms >= 0)
    && Math.abs(elapsedMs - productMs - bytesMs - digestMs - scanMs) < 1e-6
    && render.channels === 2 && render.rate === 48000 && render.bits === 16 && render.peak === 4126
    && render.clipped === 0 && Number.isFinite(render.rms) && render.rms > 5;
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
