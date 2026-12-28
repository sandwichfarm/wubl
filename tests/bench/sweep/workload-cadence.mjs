// Schedule the editor independently of each preceding automation round trip.
// Keep missed 250 ms slots in the denominator. One delayed callback may
// dispatch the current slot, never a burst of overdue editor changes.
export function editorCadence(seconds, now = () => performance.now()) {
  const period = 250, duration = seconds*1000;
  const start = now(), planned = Math.ceil(duration/period);
  let next = 0, sent = 0;
  const elapsed = () => now()-start;
  async function take(wait) {
    const due = Math.min(duration,next*period);
    let at = elapsed();
    while (at < due) {
      await wait(Math.ceil(due-at));
      at = elapsed();
    }
    if (at >= duration) return null;
    const slot = Math.floor(at/period);
    next = slot+1;
    const mode = sent++ % 2 ? 'ARRANGE' : 'MIX';
    return { slot, mode, intendedMs:slot*period, startedMs:at, latenessMs:at-slot*period };
  }
  return { elapsed, take, planned, missed:() => planned-sent };
}

export function editorSummary(events, planned) {
  const js = events.map(e => e.js);
  const completed = events.filter((event,index) =>
    event.slot === index && event.mode === (index % 2 ? 'ARRANGE' : 'MIX') &&
    event.actualView === (index % 2 ? 'timeline' : 'mix') && event.visible === true &&
    event.intendedMs === index*250 && event.startedMs >= event.intendedMs &&
    event.startedMs < event.intendedMs+250 && event.latenessMs === event.startedMs-event.intendedMs &&
    Number.isFinite(event.js) && event.js >= 0 && Number.isFinite(event.afterFrameMs) &&
    event.afterFrameMs >= event.js && Number.isFinite(event.roundTripMs) && event.roundTripMs >= 0);
  return {
    complete:planned > 0 && planned === events.length && completed.length === planned,
    planned, observed:events.length, missed:planned-events.length, jsBudgetMs:8, jsOverBudget:js.filter(t=>t>8).length,
  };
}
