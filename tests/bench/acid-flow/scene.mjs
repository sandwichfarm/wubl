import { bassline, config } from './fixture.mjs';

export async function arrange(page, projections) {
  const lines = projections.map((_, i) => bassline(i));
  const ids = await page.evaluate(({ projections, lines }) => {
    const s = window.__wubl;
    while (s.project.tracks.length < lines.length) {
      if (s.addTrack({ at: s.project.tracks.length }) === null) throw Error('Insufficient track capacity');
    }
    // Hold the same headroom at every count, including 32 simultaneous attacks.
    s.edit(p => ({ ...p, tracks: p.tracks.map(track => ({ ...track, volume: -30 })) }));
    return lines.map((notes, track) => {
      if (projections[track] === null) s.addDevice('acid', track);
      else s.addDevice('acid', track, projections[track]);
      s.createClip(track, 0);
      s.setClipNotes(track, 0, () => notes);
      return s.project.tracks[track].instrument.id;
    });
  }, { lines, projections });
  await page.waitForFunction(ids => ids.every(id => {
    const d = window.__wubl.studio.deviceInfo(id);
    if (d?.status === 'stopped') throw Error(d.error || 'Acid stopped');
    return d?.status === 'streaming';
  }), ids);
}

// Executed in the page. Match #177's complete meter intervals. The first accepted snapshot
// must be after the Workbench suppression period and the full two seconds of warmup.
export async function liveWindow({ count, config, measure = true }) {
  const s = window.__wubl, st = s.studio;
  if (s.devices.length !== count || st.ctx.sampleRate !== config.sampleRate || st.horizonLock !== config.horizonMs) {
    throw Error('Unexpected Studio configuration');
  }
  s.launchScene(0);
  const warmUntil = st.audibleFrame + 2 * config.sampleRate;
  const peaks = Array(count).fill(0);
  const port = st.audio.node.port;
  const { first, last, liveMs } = await new Promise((resolve, reject) => {
    let first;
    const timer = setTimeout(() => {
      port.removeEventListener('message', meter);
      reject(Error('Silent mixer stalled'));
    }, 20000);
    function meter({ data: m }) {
      if (m.t !== 'meters') return;
      if (!first) {
        if (st.quiet.depth || m.frame < Math.max(warmUntil, st.quiet.until)) return;
        first = { frame: m.frame, start: measure ? performance.now() : 0, starved: m.starved, health: st.health() };
        return;
      }
      for (let i = 0; i < count; i++) peaks[i] = Math.max(peaks[i], m.peaks[i]);
      if (m.frame - first.frame < config.liveSeconds * config.sampleRate) return;
      port.removeEventListener('message', meter);
      clearTimeout(timer);
      resolve({ first, last: m, liveMs: measure ? performance.now() - first.start : null });
    }
    port.addEventListener('message', meter);
  });
  const liveFrames = last.frame - first.frame;
  const xruns = Array.from(last.starved, (v, i) => v - first.starved[i]);
  if (xruns.length < count || xruns.length !== first.starved.length || xruns.some(v => !Number.isInteger(v) || v < 0)) {
    throw Error('Missing or reset mixer counters');
  }
  const blocks = st.health().map(d => d.blocks - first.health.find(b => b.id === d.id)?.blocks);
  if (!s.playing || blocks.length !== count || !blocks.every(n => Number.isSafeInteger(n) && n > 0) ||
      !peaks.every(p => Number.isFinite(p) && p > 0.001)) throw Error('Incomplete live trial');
  const masked = !!st.quiet.depth || st.quiet.until > first.frame;
  return { liveFrames, liveMs, liveXruns: xruns.reduce((a, b) => a + b, 0), minBlocks: Math.min(...blocks),
    peaks, blocks, masked, leadFrames: st.leadFrames, healthEvents: st.healthLog.length, routing: st.routingDiagnostics };
}

async function bounce(measure) {
  const start = measure ? performance.now() : 0;
  const result = await window.__wubl.studio.renderBuffers([{ row: 0, bars: 2 }], 0, [{ only: null, tap: 'master' }]);
  return { result, ms:measure ? performance.now() - start : null };
}

// Keep both arrays in the page. Only the result of the comparison crosses
// the Playwright boundary, after both product and process measurements.
async function verifyBounces({ renders, block, blocks }) {
  const [{ result:warm, ms:firstExportMs }, { result:output, ms:exportMs }] = renders;
  for (const result of [warm, output]) {
    if (result.skipped.length || result.frames !== block * blocks || !(result.pcm[0] instanceof Float32Array) ||
        result.pcm[0].length !== result.frames * 2) throw Error('Incomplete stereo export');
  }
  let exportPeak = 0;
  for (let i = 0; i < output.pcm[0].length; i++) {
    const sample = output.pcm[0][i];
    if (!Number.isFinite(sample) || !Object.is(sample, warm.pcm[0][i])) throw Error('Invalid or non-repeatable export');
    exportPeak = Math.max(exportPeak, Math.abs(sample));
  }
  if (exportPeak <= 0.001 || exportPeak >= 1) throw Error('Silent or overloaded mix');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', output.pcm[0]));
  const pcmSha256 = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
  return { firstExportMs, exportMs, exportFrames:output.frames, exportPeak, pcmSha256 };
}

export async function exportScene(page, { block, blocks, measure = true }, mark) {
  const renders = [];
  try {
    for (const pass of [1, 2]) {
      await mark?.('export-' + pass + '-start');
      renders.push(await page.evaluateHandle(bounce, measure));
      await mark?.('export-' + pass + '-end');
    }
    return await page.evaluate(verifyBounces, { renders, block, blocks });
  } finally {
    await Promise.all(renders.map(handle => handle.dispose()));
  }
}

export async function scene(page, row, layoutProof, mark) {
  row.stage = 'mount';
  await arrange(page, Array(row.count).fill(row.arm === 'A' ? null : row.projection));
  const { arm, count } = row;
  Object.assign(row, await layoutProof(page, { arm, count, fixture: 'acid' }));
  await mark?.('admitted');
  row.stage = 'live';
  await mark?.('live-start');
  Object.assign(row, await page.evaluate(liveWindow, { count, config }));
  await mark?.('live-end');
  row.stage = 'export';
  Object.assign(row, await exportScene(page, config, mark));
  row.stage = 'check';
}
