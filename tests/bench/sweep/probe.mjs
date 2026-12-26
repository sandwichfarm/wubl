// Call in the page immediately before starting playback. Carry the last
// startup frame through the measurement boundary, including the first gap.
export function prepareStartupProbe() {
  window.__watchPlaybackStart = () => {
    const st = window.__wubl.studio, scheduler = st.scheduler, next = scheduler.next;
    const initial = st.skippedBlocks;
    const requested = scheduler.frontier;
    const clock = st.audibleFrame;
    const pressedAt = performance.now();
    let previous, skipped = 0, first;
    function observe(...args) {
      const plan = next.apply(this,args);
      if (plan.playing) {
        if (previous === undefined) {
          first = { requested, scheduled:plan.t0, clock, toPlanMs:performance.now()-pressedAt };
          if (Number.isSafeInteger(requested)) skipped += Math.max(0, (plan.t0-requested)/512);
        } else skipped += Math.max(0, (plan.t0 - previous) / 512 - 1);
        previous = plan.t0;
      }
      return plan;
    }
    scheduler.next = observe;
    window.__finishPlaybackStart = () => {
      if (st.scheduler !== scheduler || scheduler.next !== observe) throw Error('Startup observer lost the live scheduler');
      scheduler.next = next;
      delete window.__finishPlaybackStart;
      delete window.__watchPlaybackStart;
      if (Number.isFinite(initial)) skipped = Math.max(skipped,st.skippedBlocks-initial);
      if (previous === undefined || !Number.isSafeInteger(skipped)) throw Error('Missing startup schedule');
      return {previous,skipped,first};
    };
  };
}

// Installed with page.evaluate so baseline and candidate use the same receipt accounting.
// Track accepted replies by (instance, t0). A silent stop cannot make the measured workload cheaper.
export function installProbe(rings) {
  const s = window.__wubl, st = s.studio, scheduler = st.scheduler;
  const expected = new Set(s.devices.map(d => d.instanceId));
  const startup = window.__finishPlaybackStart?.();
  const next = scheduler.next, onBlock = st.onBlock, sendRender = st.sendRender;
  const chainRequested = st.chainRequested, chainCompleted = st.chainCompleted;
  const numericJobs = !!st.governor;
  const waiting = new Map(), completed = new Map(), reply = [], margin = [], dispatchClockMargin = [], gaps = [];
  const duplicateWindowBlocks = 256;
  const onAudio = st.onAudio;
  const trackPeaks = s.project.tracks.map(() => 0), noteOns = trackPeaks.slice();
  let end;
  function counters() {
    const d = st.audio.diagnostics;
    return { xruns: st.xruns, lost: st.lostBlocks, nativeLost: d?.lost ?? null, late: d?.late ?? null, dropped: d?.dropped ?? null };
  }
  st.onAudio = function(m) {
    if (!end && m.t === 'meters') {
      for (let i=0; i<trackPeaks.length; i++) trackPeaks[i] = Math.max(trackPeaks[i], m.peaks[i] ?? 0);
    }
    return onAudio.call(this, m);
  };
  // The clock posted to Studio can be queued behind a long task. Web Audio also exposes the
  // current render quantum. Native exposes the most recent submitted frame via its callback.
  const mixerFrame = st.audio.native ? () => st.audibleFrame : () => Math.round(st.ctx.currentTime * 48000);
  let scheduled = 0, sent = 0, delivered = 0, duplicate = 0, late = 0, events = 0, skipped = 0;
  let latePcmReplies = 0, sinkStageRequests = 0;
  let previous = startup?.previous, last, drainGaps = 0, drainPlans = 0, atPause;
  scheduler.next = function (...args) {
    const t = performance.now(), p = next.apply(this, args);
    if (p.playing) {
      const gap = previous === undefined ? 0 : Math.max(0, (p.t0 - previous) / 512 - 1);
      previous = p.t0;
      if (end) {
        drainPlans++;
        drainGaps += gap;
        return p;
      }
      skipped += gap;
      if (last !== undefined) gaps.push(t - last);
      last = t;
      scheduled++;
      waiting.set(p.t0, { t, sent: new Set(), received: new Set() });
      for (let i=0; i<p.notes.length; i++) {
        const list = p.notes[i];
        events += list.length;
        for (const event of list) if (event.kind === 'on') noteOns[i]++;
      }
    }
    return p;
  };
  function request(session, t0) {
    const row = waiting.get(t0), id = session.info.instanceId;
    if (row && expected.has(id)) { row.sent.add(id); sent++; }
  }
  function seen(session, t0) {
    const id = session.info.instanceId;
    return (waiting.get(t0)?.received ?? completed.get(t0))?.has(id) ?? false;
  }
  function accept(session, t0) {
    if (seen(session, t0)) { duplicate++; return; }
    const row = waiting.get(t0), id = session.info.instanceId;
    if (!row?.sent.has(id) || session.info.status === 'stopped') return;
    row.received.add(id);
    delivered++;
    const frame = mixerFrame();
    if (t0 < frame) {
      late++;
      latePcmReplies++;
    }
    if (row.received.size === expected.size && row.sent.size === expected.size) {
      reply.push(performance.now() - row.t);
      margin.push((t0 - frame) / 48);
      dispatchClockMargin.push((t0 - st.audibleFrame) / 48);
      waiting.delete(t0);
      completed.set(t0, row.received);
      if (completed.size > duplicateWindowBlocks) completed.delete(completed.keys().next().value);
    }
  }
  st.sendRender = function(session, render) {
    const ret = sendRender.call(this, session, render);
    request(session, render.t0);
    return ret;
  };
  st.onBlock = function(session, m, checked) {
    const job = st.jobs.get(numericJobs ? m.t0 * rings + session.info.track : session.info.track + ':' + m.t0);
    const valid = job && job.stage === session.info.slot && Number(m.frames) === 512;
    const repeated = seen(session, m.t0);
    const ret = onBlock.call(this, session, m, checked);
    if (repeated) duplicate++;
    else if (valid) accept(session, m.t0);
    return ret;
  };
  if (chainRequested) st.chainRequested = function(...args) {
    const [stages,t0]=args;
    if (waiting.has(t0)) sinkStageRequests += stages.length;
    for (const session of stages) request(session, t0);
    return chainRequested.apply(this, args);
  };
  if (chainCompleted) st.chainCompleted = function(...args) {
    const [stages,t0]=args;
    const ret = chainCompleted.apply(this, args);
    for (const session of stages) accept(session, t0);
    return ret;
  };
  const enabled = st.routingDiagnostics;
  window.__wublProbe = {
    startupSkipped: startup?.skipped,
    pause() { end = counters(); atPause = st.skippedBlocks; },
    finish() {
      scheduler.next = next;
      st.onAudio = onAudio;
      const drain = counters();
      for (const k in drain) drain[k] = Number.isFinite(drain[k]) && Number.isFinite(end[k]) ? drain[k] - end[k] : null;
      const delta = Number.isFinite(atPause) ? st.skippedBlocks - atPause : 0;
      drain.skipped = drainPlans && Number.isSafeInteger(delta) && delta >= 0 ? Math.max(delta,drainGaps) : null;
      const silentTracks = [];
      for (let i=0; i<trackPeaks.length; i++) if (noteOns[i] && !(trackPeaks[i] > 0)) silentTracks.push(i);
      st.onBlock = onBlock;
      st.sendRender = sendRender;
      if (chainRequested) st.chainRequested = chainRequested;
      if (chainCompleted) st.chainCompleted = chainCompleted;
      const stats = v => {
        v.sort((a,b) => a-b);
        const q = n => v[Math.max(0,Math.ceil(v.length*n)-1)];
        return { n:v.length, p05:q(.05), median:q(.5), p95:q(.95), p99:q(.99), max:q(1) };
      };
      const overdue = [...waiting.entries()].filter(([frame]) => frame < mixerFrame());
      const overdueMissingModuleReplies = overdue.reduce((sum, [,row]) => sum + expected.size - row.received.size, 0);
      const route = st.routingDiagnostics;
      if (route) for (const k of ['sinkBlocks','directBlocks','sinkErrors']) route[k] -= enabled[k];
      delete window.__wublProbe;
      return { firstPlan:startup?.first, sinkStageRequests, reply: stats(reply), margin: stats(margin), dispatchClockMargin: stats(dispatchClockMargin),
        gaps: stats(gaps), incomplete: waiting.size, drain, trackPeaks, noteOns, silentTracks,
        expectedReplies: scheduled, scheduled, skipped, events, modulesExpected: expected.size,
        moduleSends: sent, moduleReplies: delivered, missingModuleReplies: scheduled * expected.size - delivered,
        overdueIncomplete: overdue.length, overdueMissingModuleReplies, lateModuleReplies: late,
        latePcmReplies, duplicateModuleReplies: duplicate, duplicateWindowBlocks, route };
    },
  };
}
