// Playwright serializes this whole function into the page. Read existing fields
// in a single turn after the failure. No hooks, retries or guest-supplied text.
function snapshot() {
  const { studio:st, devices } = window.__wubl;
  const now = performance.now();
  const number = n => Number.isFinite(n) ? Math.round(n) : null;
  const states = ['other', 'loading', 'streaming', 'starved', 'stopped'];
  const state = d => d ? Math.max(0, states.indexOf(d.status)) : null;
  function view(infos) {
    const rows = infos.slice(0, 64);
    const counts = { total:infos.length, sampled:rows.length };
    for (const info of rows) {
      const key = states[state(info)];
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return { rows, counts };
  }
  const engine = view(st.deviceInfos()), published = view(devices);
  const copies = new Map(published.rows.map(d => [d.instanceId, d]));
  // lastReply is the watchdog baseline. First dispatch and stall grace can
  // advance it even when the last accepted block is much older or absent.
  function slot(info) {
    const id = info.instanceId;
    const session = st.devices.get(id);
    return [
      number(info.track), number(info.slot), state(info), state(copies.get(id)),
      Number(!!session?.ready), number(session?.blocks), number(session?.outstanding),
      number(session?.sinkOutstanding ?? 0), number(now - session?.lastReply),
      session?.blocks ? number(now - session.lastBlockAt) : null,
      Number(st.mounting.has(id)), Number(st.placement.held.has(id)),
      Number(!!session?.handle?.processingWorkerHash),
    ];
  }
  function jobs() {
    // Match live_cutoff and stale_job at the Studio clock rate. A job ending
    // exactly one second behind the audible frame is still retained.
    const cutoff = st.audibleFrame - 48000;
    let first = Infinity, last = -Infinity, sampled = 0, behind = 0, stale = 0;
    for (const { t0, frames } of st.jobs.values()) {
      if (sampled === 4096) break;
      sampled++;
      first = Math.min(first, t0);
      last = Math.max(last, t0);
      if (t0 + frames < st.audibleFrame) behind++;
      if (t0 + frames < cutoff) stale++;
    }
    return { total:st.jobs.size, sampled, firstT0:number(first), lastT0:number(last),
      endedBeforeAudible:behind, retentionCutoff:number(cutoff), endedBeforeCutoff:stale };
  }
  return {
    pageNowMs:number(now), lastWatchAgeMs:st.lastWatch ? number(now - st.lastWatch) : null,
    clock:{ audible:number(st.audibleFrame), frontier:number(st.scheduler.frontier),
      horizonMs:number(st.horizonLock ?? st.horizonMs), running:!!st.audio.running, playing:!!st.scheduler.playing },
    jobs:jobs(), mounting:st.mounting.size, pending:st.host.pending.size,
    placement:{ held:st.placement.held.size, selected:st.placement.selected.size },
    xruns:number(st.xruns), skipped:number(st.skippedBlocks), lost:number(st.lostBlocks),
    cancelled:number(st.cancelledChains), engine:engine.counts, published:published.counts, states,
    columns:['track','slot','engine','published','ready','blocks','outstanding','sinkOutstanding',
      'lastReplyAgeMs','lastBlockAgeMs','mounting','held','worker'],
    slots:engine.rows.map(slot),
  };
}

// A closed or stalled renderer must never replace or indefinitely delay the
// original failure. The round trip measures just this diagnostic on Node's
// clock. All ages use the page clock at evaluation, after the failed wait.
async function afterFailure(page) {
  let timer, data;
  const start = performance.now();
  try {
    const limit = new Promise(resolve => { timer = setTimeout(() => resolve({ unavailable:true, timedOut:true }), 750); });
    data = await Promise.race([page.evaluate(snapshot), limit]);
  } catch {
    data = { unavailable:true };
  }
  clearTimeout(timer);
  return { roundTripMs:Math.ceil(performance.now() - start), ...data };
}

export async function awaitProcessorReadiness(page) {
  try {
    await page.waitForFunction(() => {
      const devices = window.__wubl.devices;
      const failed = devices.find(d => d.status === 'stopped');
      if (failed) throw new Error(failed.kind + ' stopped ' + failed.error);
      return devices.length === 64 && devices.every(d => d.status === 'streaming');
    }, undefined, { timeout: 8000 });
  } catch (cause) {
    const sample = await afterFailure(page);
    throw new Error('Processor readiness failed, post-failure sample ' + JSON.stringify(sample), { cause });
  }
}

// Streaming can mean that the accepted blocks are already late. Check one
// fixed window of actual playback, independently of the admission deadline.
async function playScene() {
  const app = window.__wubl, st = app.studio;
  const { audio, onBlock, skippedBlocks, lostBlocks, xruns } = st;
  const { send, ctx } = audio;
  const expected = new Set(st.devices.values());
  const rows = new Map();
  const first = st.scheduler.frontier;
  let quiet = st.quiet.until;
  if (st.scheduler.playing || st.quiet.depth || expected.size !== 64) throw Error('Unexpected processor setup');
  function interval(t0) {
    if (!rows.has(t0)) rows.set(t0, { accepted:new Set(), posted:new Set() });
    return rows.get(t0);
  }
  st.onBlock = function(session, reply, checked) {
    const previous = session.blocks;
    const ok = onBlock.call(this, session, reply, checked);
    if (ok && session.blocks === previous + 1 && expected.has(session)) {
      interval(reply.t0).accepted.add(session);
    }
    return ok;
  };
  audio.send = function(message, ...args) {
    const sent = send.call(this, message, ...args);
    if (message.t === 'quiet') quiet = message.reset ? message.until : Math.max(quiet, message.until);
    if (message.t === 'blk' && message.track >= 0 && message.track < 32
      && Math.round(ctx.currentTime * ctx.sampleRate) <= message.t0) {
      interval(message.t0).posted.add(message.track);
    }
    return sent;
  };
  try {
    app.togglePlay();
    if (!st.scheduler.playing) throw Error('The processor scene did not start');
    const { frame, pcm, missingFrames } = await st.listen(2, null);
    if (!st.scheduler.playing) throw Error('The processor scene stopped during capture');
    // Load quiet can cover the first second. Require the same unmasked
    // interval for all 64 replies, 32 timely ring posts and master signal.
    const complete = [...rows].filter(([t0, row]) => {
      const offset = (t0 - frame) * 2;
      return t0 >= Math.max(quiet, first, frame) && offset + 1024 <= pcm.length
        && row.accepted.size === 64 && row.posted.size === 32
        && pcm.subarray(offset, offset + 1024).some(sample => sample !== 0);
    });
    const intact = [...expected].every(s => st.devices.get(s.info.instanceId) === s && s.info.status !== 'stopped');
    return { complete:complete.length, intact, frames:pcm.length / 2, finite:pcm.every(Number.isFinite),
      missingFrames, xruns:st.xruns - xruns, skipped:st.skippedBlocks - skippedBlocks, lost:st.lostBlocks - lostBlocks };
  } finally {
    audio.send = send;
    st.onBlock = onBlock;
    if (st.scheduler.playing) app.togglePlay();
  }
}

export async function verifyProcessorPlayback(page) {
  const result = await page.evaluate(playScene);
  if (!result.complete || !result.intact || !result.finite || result.frames !== 96000
    || [result.missingFrames, result.xruns, result.skipped, result.lost].some(n => n !== 0)) {
    throw Error('Incomplete processor playback ' + JSON.stringify(result));
  }
  return result;
}
