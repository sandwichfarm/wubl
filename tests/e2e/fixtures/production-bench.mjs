// Playwright serializes this function. Only return host-defined effect scenarios
// and finite durations. Report details may contain arbitrary module text.
function timingFor(kind) {
  const bench = window.__wubl?.bench;
  const report = bench?.test;
  if (bench?.kind !== kind || !report?.cpu) return null;
  const { worst, ms_per_block, scenarios } = report.cpu;
  const names = ['silence', 'dc', 'response', 'dry', 'params', 'aliasing', 'level', 'thd', 'stability', 'sameness', 'load'];
  const duration = value => Number.isFinite(value) && value >= 0 ? value : null;
  const rows = {};
  for (const name of names) {
    if (Object.hasOwn(scenarios ?? {}, name)) rows[name] = duration(scenarios[name]);
  }
  return {
    rendered_s: duration(report.rendered_s), took_ms: duration(report.took_ms),
    cpu: { ms_per_block: duration(ms_per_block), worst: names.includes(worst) ? worst : null, scenarios: rows },
  };
}

export async function failedBenchTiming(page, kind, completed) {
  if (!completed) return null;
  try { return await page.evaluate(timingFor, kind); }
  catch {
    // A lost page cannot supply diagnostics. Keep the original assertion failure.
    return null;
  }
}
