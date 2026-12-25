// The scripted Workbench request uses the default five rotated runs of each scenario.
const scenarios = ['idle (no notes)', '1 note held', '2 notes held', '4 notes held',
  '8 notes held', '16 notes held', '0.5 s after release'];

function interval(value, bounds) {
  return Number.isFinite(value) && Array.isArray(bounds) && bounds.length === 2
    && bounds.every(Number.isFinite) && bounds[0] <= value && bounds[1] >= value;
}

function measuredRows(rows) {
  return Array.isArray(rows) && rows.length === scenarios.length && rows.every((r, i) =>
    r.scenario === scenarios[i] && r.runs === 5 && r.ms_per_block >= 0 && interval(r.ms_per_block, r.ci95));
}

export function measuredInstrument(profile) {
  if (profile?.measured_in_module !== true || profile.role !== 'instrument' || !measuredRows(profile.rows)) return false;
  const fit = profile.per_voice;
  if (!fit || !interval(fit.ms, fit.ci95)) return false;
  // profileModule tests the lower bound before rounding its public interval to three decimals.
  if (fit.significant === true) return fit.ci95[0] >= 0 && profile.per_voice_ms === fit.ms;
  return fit.significant === false && fit.ci95[0] <= 0 && !Object.hasOwn(profile, 'per_voice_ms');
}
