// Runs in the renderer through evaluateHandle. A hidden window can paint once
// per second. Take a complete observation on each Studio notification so a
// short note between paints is still checked against the actual UI meter.
export function observeRoute(s = window.__wubl) {
  const { studio } = s;
  const counters = studio.health().map(d => [d.id, d.blocks]);
  if (counters.length !== 3) throw new Error('Expected three processors before playback');
  s.backToTimeline();
  s.seek(0);
  s.togglePlay();
  const report = {
    counters, callbacks: studio.audio.diagnostics.callbacks, frame: studio.audibleFrame,
    samples: 0, uiPeak: 0, enginePeak: 0,
  };

  function sample() {
    if (report.passed) return;
    const frames = studio.audibleFrame - report.frame;
    const callbacks = studio.audio.diagnostics.callbacks - report.callbacks;
    const master = Math.max(...s.meters.master);
    const blocks = counters.map(([id, n]) => studio.healthOf(id).blocks - n);
    const produced = blocks.every(n => n > 0);
    report.samples++;
    report.uiPeak = Math.max(report.uiPeak, master);
    report.enginePeak = Math.max(report.enginePeak, ...studio.meters.master);
    report.latest = { playing: s.playing, frames, callbacks, master, blocks, xruns: s.xruns, error: s.audioError };
    report.first ??= report.latest;
    if (s.playing) report.playing ??= report.latest;
    if (produced) report.produced ??= report.latest;
    if (master > 0.01) report.audible ??= report.latest;
    if (s.playing && frames > 4096 && callbacks > 0 && master > 0.01 && produced) {
      report.passed = report.latest;
    }
  }

  return { report, unsubscribe: studio.subscribe(sample) };
}
