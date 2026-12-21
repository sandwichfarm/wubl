export function requestedScope(env) {
  const scope=env.THROTTLE_SCOPE ?? 'page';
  if (!['page','frames'].includes(scope)) throw Error('THROTTLE_SCOPE must be page or frames');
  return scope;
}

// Historical rows used a single top-page CDP session. Treat an explicitly
// unknown scope as unverifiable even if playback counters look clean.
export const scopeOf = row => row.throttleScope===undefined ? 'page' : row.throttleScope;

export function throttleEvidence(row) {
  const targets=row.throttleTargets;
  if (scopeOf(row)==='page') return !targets;
  return scopeOf(row)==='frames' && targets?.scope==='frames' && targets.unchanged===true &&
    Number.isInteger(targets.frames) && targets.frames>row.N &&
    Number.isInteger(targets.sessions) && targets.sessions>0 && targets.sessions<=targets.frames;
}

// A CDP rate on the top page does not reach out-of-process frames. Attach
// after the song has mounted and keep the sessions alive through playback.
export async function throttleTargets(page, allFrames=false) {
  const frames=page.frames(), children=frames.filter(f=>f!==page.mainFrame());
  let changed=false;
  if (allFrames) {
    const changedTarget=()=>{ changed=true; };
    for (const event of ['frameattached','framedetached','framenavigated']) page.on(event,changedTarget);
  }
  const sessions=[await page.context().newCDPSession(page)];
  if (allFrames) {
    for (const frame of children) {
      try { sessions.push(await page.context().newCDPSession(frame)); }
      catch (error) {
        // Playwright explicitly reports when the parent already owns a frame.
        if (!String(error).includes('This frame does not have a separate CDP session')) throw error;
      }
    }
  }
  return {
    detail:{scope:allFrames?'frames':'page',frames:frames.length,sessions:sessions.length},
    async apply(rate) {
      await Promise.all(sessions.map(session=>session.send('Emulation.setCPUThrottlingRate',{rate})));
    },
    unchanged() {
      const current=new Set(page.frames());
      return !changed && current.size===frames.length && frames.every(frame=>current.has(frame));
    },
  };
}
