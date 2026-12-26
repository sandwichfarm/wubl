// Interrupt a real tier change, restore the requested patch on either side of
// the disconnection, then ask the processor itself for the resulting value.
export async function recoverTier(when) {
  const s = window.__wubl, st = s.studio, device = st.devices.get('acoustic');
  const port = st.host.worker, channel = device.recovery;
  if (!port?.terminate || !channel || !device.quality) throw Error('A recoverable Piano sink is required');
  const original = st.onDeviceMessage;
  const withdrawn = when === 'withdrawn';
  const read = id => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Processor state query timed out')), 2000);
    st.onDeviceMessage = function(session, ref, message, checked) {
      if (session === device && message?.type === 'state' && message.id === id) {
        clearTimeout(timer);
        resolve(message.state.params);
      }
      return original.call(this, session, ref, message, checked);
    };
    device.handle.send({type:'state.get',id});
  });
  const restore = () => {
    window.__qualityCheck.busy(false);
    st.setAdaptiveQuality(false);
    if (!withdrawn) st.restoreState(s.project.tracks[0].instrument);
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
  const post = port.postMessage, ledger = channel.events, begin = channel.begin;
  try {
    // A restore may carry values absent from every pending render. Change
    // TOUCH on the processor alone, then lose the entire restore message.
    const patch = when === 'patch';
    const originalPatch = await read('original');
    if (patch) device.handle.send({type:'state.set',state:{params:{touch:-17}}});
    const before = patch ? await read('before') : originalPatch;
    const start = {xruns:st.xruns, lost:st.lostBlocks, blocks:device.blocks};
    let interrupted = false, restored = false, priorReplays;
    const restoreOnce = () => { priorReplays = ledger.reconciled; restored = true; restore(); };
    // Exercise the gap between opening the replacement queue and its first
    // render. A microtask can run too late when failure is detected on a clock.
    channel.begin = function(...args) {
      if (withdrawn) {
        // A load decision lands after the last outbound block. The user
        // disables adaptation before the following block can carry it.
        st.setAdaptiveQuality(true);
        device.quality.reduced = true;
      }
      begin.apply(this,args);
      if (when === 'after' || withdrawn) restoreOnce();
    };
    port.postMessage = function(message,...args) {
      const payload = message?.message?.payload;
      if (interrupted || payload?.type !== 'render' ||
          (!withdrawn && !payload.events.some(e => e.id === 'quality' && e.value === 1))) return post.call(this,message,...args);
      interrupted = true;
      port.terminate();
      if (when === 'before' || patch) queueMicrotask(restoreOnce);
    };
    if (!withdrawn) st.setAdaptiveQuality(true);
    const deadline = performance.now() + 7000;
    while (!channel.resumed && performance.now() < deadline) await wait(20);
    if (!interrupted || !restored || !channel.resumed || device !== st.devices.get('acoustic')) throw Error('Piano did not resume');
    await wait(350);
    const after = await read('after');
    const touch = patch ? {original:originalPatch.touch, before:before.touch, after:after.touch} : undefined;
    return {when, before:before.quality, after:after.quality, touch, requested:s.project.tracks[0].instrument.params.quality,
      reduced:device.quality.reduced, resumed:channel.resumed, streaming:device.info.status === 'streaming',
      priorReplays, reconciled:ledger.reconciled, xruns:st.xruns-start.xruns, lost:st.lostBlocks-start.lost,
      blocks:device.blocks-start.blocks};
  } finally {
    st.onDeviceMessage = original;
    channel.begin = begin;
    port.postMessage = post;
    window.__qualityCheck.busy(false);
  }
}
