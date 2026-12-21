// In a fresh benchmark profile, interrupt the stopped starter song between
// dispatch and delivery. The host clock keeps rendering for live audition.
export function armReplacement() {
  const st = window.__wubl.studio, g = st.governor;
  if (!g?.pending || st.scheduler.playing) throw Error('Expected the stopped studio with a load governor');
  const update = g.update, dispatch = st.dispatch;
  const initial = st.routingDiagnostics.retiredMeasurements ?? 0;
  const report = { stalls: 0, pending: 0, maxCooldownMs: 0 };
  g.update = function(now, ...args) {
    const changed = update.call(this, now, ...args);
    if (this.report.stalled) report.stalls++;
    report.maxCooldownMs = Math.max(report.maxCooldownMs, Math.round(this.horizonPolicy.retryAfter - now));
    return changed;
  };
  window.__finishReplacement = () => {
    g.update = update;
    return { ...report, retired: (st.routingDiagnostics.retiredMeasurements ?? 0) - initial };
  };
  // Resolve inside dispatch so the project is replaced in the same task.
  window.__awaitReplacementBlock = () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      st.dispatch = dispatch;
      reject(Error('No starter blocks to replace'));
    }, 2000);
    st.dispatch = function(...args) {
      const result = dispatch.apply(this, args);
      if (g.pending.size) {
        clearTimeout(timer);
        st.dispatch = dispatch;
        report.pending = g.pending.size;
        resolve();
      }
      return result;
    };
  });
}
