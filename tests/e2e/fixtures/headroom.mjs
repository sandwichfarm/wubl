import assert from 'node:assert/strict';

// On failure identify incomplete admissions separately from a delayed display.
// Do not change the workload, extend its 30 s limit or try to launch it again.
export async function checkStartup(page, setup, options) {
  try {
    return await page.evaluate(setup, options);
  } catch (cause) {
    const status = await page.evaluate(() => {
      const { studio, devices } = window.__wubl;
      const engine = studio.deviceInfos();
      function count(rows) {
        const totals = new Map();
        for (const { status } of rows) totals.set(status, (totals.get(status) ?? 0) + 1);
        return Object.fromEntries(totals);
      }
      const pending = engine.filter(d => d.status !== 'streaming').map(d => ({
        kind:d.kind, track:d.track, slot:d.slot, state:d.status, error:d.error?.slice(0, 256),
      }));
      return { engine:count(engine), ui:count(devices), mounting:studio.mounting.size, pending };
    });
    throw new Error('Workload setup failed ' + JSON.stringify(status), { cause });
  }
}

// Keep actual dispatch and replies untouched. A recovered processor must still fail the test.
export function observeHeadroom({ masterRing, trackVocoder, liveVocoder, loaded }) {
  const s = window.__wubl, st = s.studio;
  const { stopDevice, sendRender, onBlock } = st;
  const state = window.__headroom = { stops:[], liveInput:false, trackInput:false, complete:false };
  const expected = new Set(loaded.map(d => d.id));
  const accepted = new Map();
  const baseline = { xruns:st.xruns, skipped:st.skippedBlocks, lost:st.lostBlocks, cancelled:st.cancelledChains };
  const blocks = new Map();
  function interval(t0) {
    if (!blocks.has(t0)) blocks.set(t0, { ids:new Set(), hot:false, audible:false });
    if (blocks.size > 64) blocks.delete(blocks.keys().next().value);
    return blocks.get(t0);
  }
  function observeInput(track, render) {
    if (render.sidechain?.some(v => Math.abs(v) > 0)) {
      if (track === liveVocoder) state.liveInput = true;
      if (track === trackVocoder) state.trackInput = true;
    }
    if (!state.complete && track === masterRing && render.input.some(v => Number.isFinite(v) && Math.abs(v) > 4)) {
      interval(render.t0).hot = true;
    }
  }
  function observeExport(track, render) {
    const pass = state.export;
    if (track === trackVocoder && render.sidechain?.some(v => Math.abs(v) > 0)) pass.trackInput = true;
    if (track === liveVocoder && render.sidechain) pass.liveInput = true;
    if (track !== masterRing || pass.first) return;
    const input = render.input;
    pass.first = {
      samples:input.length, excursions:input.filter(v => Math.abs(v) > 4).length,
      finite:input.every(Number.isFinite), left:input[44], right:input[657],
    };
  }
  st.stopDevice = function(session, reason) {
    const { kind, track, slot } = session.info;
    state.stops.push({ kind, track, slot, reason });
    return stopDevice.call(this, session, reason);
  };
  st.sendRender = function(session, render) {
    if (st.exporting) observeExport(session.info.track, render);
    else if (render.playing) observeInput(session.info.track, render);
    return sendRender.call(this, session, render);
  };
  st.onBlock = function(session, block, checked) {
    if (st.exporting || !s.playing) return onBlock.call(this, session, block, checked);
    const { track, instanceId } = session.info;
    // The mixer can take ownership of PCM during onBlock. Only received() increments
    // blocks, after Studio has checked the sample plane, job owner and active stage.
    const audible = track === masterRing && block.pcm instanceof Float32Array
      && block.pcm.some(v => Number.isFinite(v) && Math.abs(v) > 0);
    const before = session.blocks;
    const result = onBlock.call(this, session, block, checked);
    if (session.blocks !== before + 1 || !expected.has(instanceId)) return result;
    const row = interval(block.t0);
    row.ids.add(instanceId);
    accepted.set(instanceId, Math.max(accepted.get(instanceId) ?? -1, block.t0));
    if (audible) row.audible = true;
    if (row.audible && row.ids.size === expected.size) {
      state.complete ||= row.hot;
      state.lastComplete = Math.max(state.lastComplete ?? -1, block.t0);
    }
    return result;
  };
  const sameSlot = (info, kind, track, slot) => info?.kind === kind && info.track === track && info.slot === slot;
  window.__headroomStatus = frontier => {
    const current = st.deviceInfos();
    const active = new Map(current.map(d => [d.instanceId, d]));
    const published = new Map(s.devices.map(d => [d.instanceId, d]));
    const mismatches = [];
    for (const { id, kind, track, slot } of loaded) {
      const session = st.devices.get(id), info = active.get(id), copy = published.get(id);
      const same = sameSlot(info, kind, track, slot);
      const publishedSame = sameSlot(copy, kind, track, slot);
      if (!same || !publishedSame || info.status !== 'streaming' || copy.status !== info.status) {
        mismatches.push({ id, kind, track, slot, same, publishedSame, active:info?.status, published:copy?.status,
          ready:session?.ready, error:info?.error, outstanding:session?.outstanding,
          replies:session?.blocks, acceptedT0:accepted.get(id) });
      }
    }
    return {
      stops:state.stops.slice(), complete:state.complete, lastComplete:state.lastComplete,
      total:current.length, unique:active.size, streaming:current.filter(d => d.status === 'streaming').length,
      visible:s.devices.length, displayed:s.devices.filter(d => d.status === 'streaming').length, mismatches,
      frame:st.audibleFrame, frontier:st.scheduler.frontier, horizon:st.horizonLock ?? st.horizonMs,
      xruns:st.xruns - baseline.xruns, skipped:st.skippedBlocks - baseline.skipped,
      lost:st.lostBlocks - baseline.lost, cancelled:st.cancelledChains - baseline.cancelled,
      jobs:st.jobs.size, mounting:st.mounting.size, recent:st.healthLog.slice(-4),
      missing:frontier === undefined ? [] : [...expected].filter(id => !(accepted.get(id) >= frontier)),
    };
  };
}

export async function awaitPlayback(page) {
  try {
    await page.waitForFunction(() => {
      const s = window.__wubl, h = window.__headroom;
      if (h.stops.length) throw Error(JSON.stringify(h.stops));
      return s.playing && s.live === 'on' && s.studio.liveStats()?.frames > 0
        && h.liveInput && h.trackInput && h.complete;
    });
  } catch (cause) {
    // Capture only after the original guard fails. A later snapshot cannot turn a timeout into a pass.
    const snapshot = await page.evaluate(() => {
      const s = window.__wubl, h = window.__headroom;
      const signal = {
        playing:s.playing, live:s.live, liveFrames:s.studio.liveStats()?.frames ?? 0,
        liveInput:h.liveInput, trackInput:h.trackInput, complete:h.complete,
      };
      return { signal, health:window.__headroomStatus(0) };
    });
    throw new Error('Playback incomplete ' + JSON.stringify(snapshot), { cause });
  }
}

export async function assertHealthy(page, phase, count) {
  // A reply can restore streaming between UI publications. Keep the synchronous
  // engine observation and the first subsequent publication separate.
  const current = await page.evaluate(count => {
    const h = window.__headroomStatus();
    const stale = h.displayed !== count || h.visible !== count || h.mismatches.length;
    if (!h.stops.length && h.streaming === count && stale) {
      window.__headroom.nextPublication = null;
      const unsubscribe = window.__wubl.studio.subscribe(() => {
        unsubscribe();
        window.__headroom.nextPublication = window.__headroomStatus();
      });
    }
    return h;
  }, count);
  const healthy = h => h.stops.length === 0 && h.total === count && h.unique === count
    && h.streaming === count && h.mismatches.every(d => d.same);
  assert.ok(healthy(current), phase + ' engine ' + JSON.stringify(current));
  if (current.displayed === count && current.visible === count && !current.mismatches.length) return;
  // The first subsequent emission fixes the result even if the UI recovers later.
  try {
    await page.waitForFunction(() => window.__headroom.nextPublication !== null);
  } catch (cause) {
    throw new Error(phase + ' missing UI publication ' + JSON.stringify(current), { cause });
  }
  const next = await page.evaluate(() => window.__headroom.nextPublication);
  assert.ok(healthy(next) && next.visible === count && next.displayed === count && !next.mismatches.length,
    phase + ' UI publication ' + JSON.stringify({ current, next }));
}

export async function assertProgress(page, phase, frontier) {
  // A complete interval before switching editors cannot prove progress after switching.
  try {
    await page.waitForFunction(min => {
      const h = window.__headroom;
      if (h.stops.length) throw Error(JSON.stringify(h.stops));
      return h.lastComplete >= min;
    }, frontier);
  } catch (cause) {
    const health = await page.evaluate(min => window.__headroomStatus(min), frontier);
    throw new Error(phase + ' missing accepted interval ' + JSON.stringify({ frontier, health }), { cause });
  }
}
