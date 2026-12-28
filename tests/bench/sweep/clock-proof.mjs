// Opening a project allows a temporary load grace period. Start the capacity
// measurement only when it has expired naturally, without resetting any counter.
export async function awaitOpenCounters(page) {
  const marker = await page.waitForFunction(() => {
    const st = window.__wubl.studio, quiet = st.quiet;
    if (!quiet || !Number.isSafeInteger(quiet.until)) throw Error('Cannot observe the load grace period');
    return quiet.depth === 0 && st.audibleFrame >= quiet.until;
  }, null, {polling:25, timeout:10000});
  await marker.dispose();
}

export function openCounters(proof, ...names) {
  return names.length > 0 && names.every(name => {
    const p = proof?.phases?.[name], q = p?.counters;
    return p?.clocks > 0 && q?.depth === 0 && q.maskedClocks === 0 && q.quietCommands === 0 &&
      Number.isSafeInteger(q.at) && Number.isSafeInteger(q.until) && q.until >= 0 && q.at >= q.until;
  });
}

// Runs in the page for both builds. Install before the other onAudio probes,
// finish after them. Only phase boundaries read the browser's output counters.
export function installClockProof(lock) {
  const s = window.__wubl, st = s.studio, original = st.onAudio;
  const native = !!st.audio.native, phases = {};
  if (window.__clockProof) throw Error('A clock measurement is still active');
  s.setHorizonLock(lock);
  if (lock === null && !native) st.horizonMs = 40;
  let active, before, nativeDelay = null;
  const audio = st.audio, send = audio.send;
  function observeSend(message) {
    if (active?.counters && message?.t === 'quiet') active.counters.quietCommands++;
    return send.call(this, message);
  }
  function snapshot() {
    if (native) return null;
    try {
      const ctx = st.ctx, stats = ctx?.playbackStats;
      if (stats && ctx.state === 'running') return {ctx, visible:document.visibilityState === 'visible',
        count:stats.underrunEvents, ms:stats.underrunDuration*1000, totalMs:stats.totalDuration*1000};
    } catch { /* Browser sandbox can make playback statistics unavailable. */ }
    return null;
  }
  function delta(a,b) {
    if (!a || !b || a.ctx !== b.ctx) return null;
    const diff=(x,y)=>Number.isFinite(x) && Number.isFinite(y) && y>=x ? y-x : null;
    const events=Number.isSafeInteger(a.count) && Number.isSafeInteger(b.count) ? diff(a.count,b.count) : null;
    const durationMs=diff(a.ms,b.ms), elapsedMs=diff(a.totalMs,b.totalMs);
    if (events===null && durationMs===null && elapsedMs===null) return null;
    return {events,durationMs,elapsedMs,advanced:elapsedMs!==null && elapsedMs>0, visible:a.visible && b.visible};
  }
  function mark(phase) {
    const current = snapshot();
    if (active && !native) active.output = delta(before,current);
    before = current;
    active = phase ? phases[phase] = {
      clocks:0, mismatches:0, minLead:Infinity, maxLead:0, minHorizon:Infinity, maxHorizon:0,
    } : null;
    if (active && st.quiet && typeof send === 'function') active.counters = {
      at:st.audibleFrame, until:st.quiet.until, depth:st.quiet.depth, maskedClocks:0, quietCommands:0,
    };
  }
  function onAudio(m) {
    if (active && m.t === 'clock') {
      const horizon = lock ?? (native ? m.horizon : st.horizonMs);
      const lead = horizon*48 + 512;
      if (native) nativeDelay = Number.isSafeInteger(m.delay) && m.delay >= 0 ? m.delay : null;
      // The native helper aligns each target to an entire 512-frame block.
      const expected = Math.ceil((m.frame+lead)/512)*512;
      const actual = native ? m.target - m.frame : st.leadFrames;
      if (!Number.isSafeInteger(lead) || !Number.isFinite(actual) || st.horizonLock !== lock ||
          (native ? m.target !== expected : actual !== lead)) active.mismatches++;
      if (active.counters && (st.quiet.depth || st.quiet.until > m.frame)) active.counters.maskedClocks++;
      active.clocks++;
      active.minLead = Math.min(active.minLead,actual);
      active.maxLead = Math.max(active.maxLead,actual);
      active.minHorizon = Math.min(active.minHorizon,horizon);
      active.maxHorizon = Math.max(active.maxHorizon,horizon);
    }
    return original.call(this,m);
  }
  st.onAudio = onAudio;
  if (typeof send === 'function') audio.send = observeSend;
  window.__clockProof = {
    mark,
    // The production backend defaults a missing native delay to zero. Retain
    // the original clock's validity separately for software-output estimates.
    nativeDelay:() => nativeDelay,
    finish() {
      mark(null);
      if (st.onAudio !== onAudio) throw Error('Unclosed audio clock probe');
      st.onAudio = original;
      if (typeof send === 'function') {
        if (audio.send !== observeSend || st.audio !== audio) throw Error('Mixer transport changed while observing counters');
        audio.send = send;
      }
      delete window.__clockProof;
      const complete = ['startup','steady','drain'].every(p=>phases[p]?.clocks>0 && phases[p].mismatches===0);
      return {native,lock,complete,phases};
    },
  };
}

export function droppedOutput(proof, ...phases) {
  // Counters can lag or be unavailable. A nonzero change proves a dropout even
  // if the sample arrived late. A zero change cannot prove physical continuity.
  return phases.some(name=>{
    const d = proof?.phases?.[name]?.output;
    return d?.events>0 || d?.durationMs>0;
  });
}

/** Validate the evidence itself, including all phase counts and the requested mode. */
export function validClockProof(proof, native, lock) {
  if (!proof || proof.complete !== true || proof.native !== native || proof.lock !== lock ||
      typeof native !== 'boolean' || (lock !== null && (!Number.isFinite(lock) || lock <= 0))) return false;
  return ['startup','steady','drain'].every(name => {
    const phase=proof.phases?.[name];
    if (!phase || !Number.isSafeInteger(phase.clocks) || phase.clocks < 1 || phase.mismatches !== 0 ||
        !Number.isFinite(phase.minLead) || !Number.isFinite(phase.maxLead) || phase.minLead < 512 || phase.maxLead < phase.minLead) return false;
    if (lock === null) return true;
    const lead=lock*48+512;
    return Number.isSafeInteger(lead) && phase.minLead >= lead && phase.maxLead <= lead + (native ? 511 : 0);
  });
}

// A zero from a stale browser sample is inconclusive. The mixer is evaluated
// separately and positive output counters always veto a clean result.
export function browserOutputStatus(proof, phase) {
  if (proof?.native) return null;
  if (droppedOutput(proof, phase)) return 'dropout';
  const d = proof?.phases?.[phase]?.output;
  return d?.advanced && d.visible && d.events === 0 && d.durationMs === 0
    ? 'zero-reported' : 'unavailable';
}
