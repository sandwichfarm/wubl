// Historical records remain readable, but experimental prototype runs cannot be
// matched to production measurements. Missing and legacy default flags are safe.
export function legacyPrototype(flags={}) {
  flags ??= {};
  const mode=flags.WUBL_DSP;
  const buffer=flags.WUBL_DSP_BUFFER;
  const query=typeof flags.QUERY==='string' ? flags.QUERY : '';
  const params=new URLSearchParams(query.replace(/^\?/, ''));
  return (mode != null && mode !== '' && mode !== 'frame') ||
    (buffer != null && buffer !== '') || params.has('dsp') || params.has('dspBuffer');
}

/** Every stage in the dense, Groove and reference layouts can use the sink.
 * Check actual requests as well as completions so fallback can't improve capacity. */
export function routingEvidence(row, flags, expected) {
  const params = new URLSearchParams(flags?.QUERY ?? '');
  const runtime = flags?.WUBL_RUNTIME_WORKER === '1' || params.get('kehto') === 'worker';
  const sink = flags?.WUBL_SINK_WORKER === '1' || params.get('sink') === 'worker';
  if (runtime && (row.placement !== 'worker' || !(row.worker?.msgPerSec > 0))) return false;
  if (!runtime && row.placement === 'worker') return false;
  if (!sink) return !row.sinkStageRequests && !row.route?.sinkBlocks;
  return row.sinkStageRequests === expected && row.route?.sinkBlocks >= row.expectedReplies;
}
