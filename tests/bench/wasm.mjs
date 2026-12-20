// pnpm build:wasm && pnpm bench:wasm [--quick]. See docs/bench-wasm.md.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { arch, cpus, loadavg, platform, release } from 'node:os';
import { gzipSync } from 'node:zlib';
import { bassline, launchOptions, openStudio, streaming, withStudio } from './wasm-studio.mjs';

const quick = process.argv.includes('--quick');
const kinds = ['acid', 'acid-wasm'];
const counts = quick ? [1, 4] : [1, 4, 8, 16, 32];
const pairs = quick ? 1 : 6;
const config = { sampleRate: 48000, block: 512, blocks: 375, warm: 64, horizonMs: 40, liveSeconds: quick ? 2 : 4 };
const audioMs = 1000 * config.blocks * config.block / config.sampleRate;

// System-wide utilization includes other processes. Capture a baseline before
// launching Chromium and one sample per trial to make contention visible.
function counters() {
  let total = 0, idle = 0;
  for (const { times } of cpus()) {
    total += times.user + times.nice + times.sys + times.idle + times.irq;
    idle += times.idle;
  }
  return { total, idle };
}

function busyPct(start) {
  const end = counters();
  return 100 * (1 - (end.idle - start.idle) / (end.total - start.total));
}

async function emptyStudio(browser, origin) {
  const view = await openStudio(browser, origin);
  await view.page.evaluate(horizon => {
    const s = window.__wubl;
    s.studio.horizonLock = horizon;
    s.usePreset('MIX');
    s.replaceProject({
      ...s.project, bpm: 120, tracks: s.project.tracks.map(t => ({
        ...t, effects: [], instrument: null, slots: t.slots.map(() => null), pan: 0,
      })),
    });
  }, config.horizonMs);
  await view.page.waitForFunction(() => window.__wubl.devices.length === 0 && window.__wubl.studio.quiet.depth === 0);
  return view;
}

function artifact(src) {
  assert(src, 'Missing ACID module. Run pnpm build:wasm first.');
  const bytes = src.wasm ? Buffer.from(src.wasm.base64, 'base64') : Buffer.from(src.html);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha256, src.hash);
  // Approximate the standalone local registry entry, including HTML escaping
  // or the manifest and base64 payload. Studio adds address only on lookup.
  const { address, ...entry } = src;
  const json = Buffer.from(JSON.stringify(entry));
  const gzip = data => gzipSync(data, { level: 9 }).length;
  return { sha256, bytes: bytes.length, gzip: gzip(bytes), entryJson: json.length, entryGzip: gzip(json) };
}

// Workbench quarantine measures the complete trip to all guests and back. One request
// per guest may be in flight. No mixer. The untimed check compares both guests here too.
async function workbench({ kinds, compare, config: { block, blocks, sampleRate, warm } }) {
  // Playwright sends this function to the page. Keep the score and the
  // reference comparison with it, outside the measured round trip.
  function eventsForBlock(index) {
    const t = index * block + 27;
    const note = 36 + Math.floor(index / 8) % 12;
    const events = [];
    if (index % 64 === 0) {
      events.push({ kind: 'param', t, id: 'wave', value: (index / 64) % 2 });
      events.push({ kind: 'param', t, id: 'poles', value: Math.floor(index / 128) % 2 });
    }
    if (index % 16 === 0) events.push({ kind: 'fx', t, note, id: 'accent', value: 0.9 });
    if (index % 8 === 0) events.push({ kind: 'on', note, t, vel: 0.65 });
    if (index % 8 === 6) events.push({ kind: 'off', note, t });
    return events;
  }

  let maxError = 0, squaredError = 0, peak = 0, different = 0;
  function compareStereo(web, wasm) {
    if (web.length !== block * 2 || wasm.length !== web.length) throw new Error('Bad stereo block length');
    for (let i = 0; i < web.length; i++) {
      const error = Math.abs(web[i] - wasm[i]);
      peak = Math.max(peak, Math.abs(web[i]));
      maxError = Math.max(maxError, error);
      squaredError += error * error;
      if (error) different++;
    }
  }

  const s = window.__wubl;
  const sources = await Promise.all(kinds.map(kind => s.moduleBytes(kind)));
  const start = performance.now();
  const drivers = await Promise.all(sources.map(src => s.studio.benchDriver(src)));
  const reset = () => Promise.all(drivers.map(d => d.reset()));
  try {
    await reset();
    const readyMs = performance.now() - start;
    if (drivers.some(d => !d.hello.encodings.includes('f32'))) throw new Error('Need stereo Float32 on both paths');
    const render = (b, events) => Promise.all(drivers.map(d => d.render(b * block, block, events)));
    for (let b = 0; b < warm; b++) await render(b, b ? [] : [{ t: 0, kind: 'on', note: 36, vel: 1 }]);
    await reset();
    const times = [];
    for (let b = 0; b < blocks; b++) {
      const events = eventsForBlock(b);
      const began = performance.now();
      const replies = await render(b, events);
      times.push(performance.now() - began);
      if (compare) compareStereo(replies[0].pcm, replies[1].pcm);
    }
    const samples = blocks * block * 2;
    if (compare) return { samples, peak, maxError, different, rmsError: Math.sqrt(squaredError / samples) };
    const total = times.reduce((a, b) => a + b, 0);
    times.sort((a, b) => a - b);
    const at = p => times[Math.ceil(times.length * p) - 1];
    return { readyMs, roundMs: total / blocks, p50: at(0.5), p95: at(0.95), p99: at(0.99),
      max: times.at(-1), overBudget: times.filter(ms => ms > 1000 * block / sampleRate).length };
  } finally {
    drivers.forEach(d => d.close());
  }
}

// Now drive real tracks through the Studio scheduler and AudioWorklet. The workbench
// suppresses XRUN counting, so it must have closed and the mount grace period must expire.
async function scene(page, kind, count) {
  const ids = await page.evaluate(({ kind, lines }) => {
    const s = window.__wubl;
    while (s.project.tracks.length < lines.length) {
      if (s.addTrack({ at: s.project.tracks.length }) === null) throw new Error('Insufficient track capacity');
    }
    // Keep headroom for 32 simultaneous attacks. Use the same gain at every count.
    s.edit(p => ({ ...p, tracks: p.tracks.map(t => ({ ...t, volume: -30 })) }));
    return lines.map((notes, track) => {
      s.addModuleAt(kind, { track, slot: 0 });
      s.createClip(track, 0);
      s.setClipNotes(track, 0, () => notes);
      return s.project.tracks[track].instrument.id;
    });
  }, { kind, lines: Array.from({ length: count }, (_, i) => bassline(i)) });
  await streaming(page, ids);

  return page.evaluate(async ({ count, config }) => {
    function verifyRender(warm, output) {
      if (output.frames !== config.block * config.blocks || output.pcm[0].length !== output.frames * 2 ||
          output.skipped.length || warm.skipped.length || warm.frames !== output.frames) throw new Error('Incomplete export');
      let peak = 0;
      for (let i = 0; i < output.pcm[0].length; i++) {
        const sample = output.pcm[0][i];
        if (!Number.isFinite(sample) || !Object.is(sample, warm.pcm[0][i])) throw new Error('Invalid or non-repeatable export');
        peak = Math.max(peak, Math.abs(sample));
      }
      if (peak <= 0.001 || peak >= 1) throw new Error('Silent or overloaded mix');
      return peak;
    }

    const s = window.__wubl, st = s.studio;
    if (s.devices.length !== count || st.ctx.sampleRate !== config.sampleRate ||
        st.horizonLock !== config.horizonMs) throw new Error('Unexpected Studio configuration');
    s.launchScene(0);
    const warmUntil = st.audibleFrame + 2 * config.sampleRate;
    const peaks = Array(count).fill(0);
    // Sample complete meter intervals. Polling the clock and reading the last
    // meter separately can miss the final report or include part of warm-up.
    const port = st.audio.node.port;
    const sample = () => new Promise((resolve, reject) => {
      let first;
      const timer = setTimeout(() => {
        port.removeEventListener('message', meter);
        reject(new Error('Silent mixer stalled'));
      }, 20000);
      function meter({ data: m }) {
        if (m.t !== 'meters') return;
        if (!first) {
          if (st.quiet.depth || m.frame < Math.max(warmUntil, st.quiet.until)) return;
          first = { frame: m.frame, start: performance.now(), starved: m.starved, health: st.health() };
          return;
        }
        for (let i = 0; i < count; i++) peaks[i] = Math.max(peaks[i], m.peaks[i]);
        if (m.frame - first.frame < config.liveSeconds * config.sampleRate) return;
        port.removeEventListener('message', meter);
        clearTimeout(timer);
        resolve({ first, last: m, liveMs: performance.now() - first.start });
      }
      port.addEventListener('message', meter);
    });
    const { first, last, liveMs } = await sample();
    const liveFrames = last.frame - first.frame;
    const liveXruns = last.starved.reduce((n, v, i) => n + v - first.starved[i], 0);
    const blocks = st.health().map(d => d.blocks - first.health.find(b => b.id === d.id).blocks);
    if (!s.playing || st.lostBlocks || st.quiet.depth || st.quiet.until > first.frame || !peaks.every(p => p > 0.001) ||
        st.healthLog.length || blocks.length !== count || blocks.some(n => n <= 0)) throw new Error('Incomplete live trial');

    const bounce = () => st.renderBuffers([{ row: 0, bars: 2 }], 0, [{ only: null, tap: 'master' }]);
    const warm = await bounce();
    const start = performance.now();
    const output = await bounce();
    const exportMs = performance.now() - start;
    const exportPeak = verifyRender(warm, output);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', output.pcm[0]));
    const pcmSha256 = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
    return { liveFrames, liveMs, liveXruns, minBlocks: Math.min(...blocks), exportMs, exportPeak, pcmSha256 };
  }, { count, config });
}

function median(xs) {
  const sorted = xs.slice().sort((a, b) => a - b);
  return (sorted[(xs.length - 1) >> 1] + sorted[xs.length >> 1]) / 2;
}

function summary(trials) {
  const round = x => Math.round(x * 1000) / 1000;
  return counts.flatMap(count => kinds.map(kind => {
    const group = trials.filter(t => t.kind === kind && t.count === count);
    assert.equal(group.length, pairs);

    const med = key => round(median(group.map(t => t[key])));
    const sum = key => group.reduce((a, t) => a + t[key], 0);
    return { count, kind, readyMs: med('readyMs'), roundMs: med('roundMs'), p50: med('p50'), p95: med('p95'),
      p99: med('p99'), overBudget: sum('overBudget'), exportMs: med('exportMs'),
      realtimeX: round(median(group.map(t => audioMs / t.exportMs))), xruns: sum('liveXruns') };
  }));
}

// Within a pair, both versions run adjacent to one another at the same track count.
// The ratio Web time / WASM time is above one when the WASM run finished sooner.
function paired(trials) {
  return counts.map(count => {
    const runs = trials.filter(t => t.count === count);
    const ratios = key => {
      const xs = Array.from({ length: pairs }, (_, pair) => {
        const time = kind => runs.find(t => t.pair === pair && t.kind === kind)[key];
        return time('acid') / time('acid-wasm');
      });
      return { min: Math.min(...xs), median: median(xs), max: Math.max(...xs), aboveOne: xs.filter(x => x > 1).length };
    };
    return { count, ready: ratios('readyMs'), round: ratios('roundMs'), export: ratios('exportMs') };
  });
}

const prior = counters();
await new Promise(resolve => setTimeout(resolve, 2000));
const baseline = { busyPct: busyPct(prior), loadAvg: loadavg() };
console.log('System before run', baseline);
await withStudio(async (browser, origin) => {
  const { page, check } = await emptyStudio(browser, origin);
  const sources = await page.evaluate(kinds => Promise.all(kinds.map(k => window.__wubl.moduleBytes(k))), kinds);
  const artifacts = sources.map(artifact);
  assert(sources[0].html && sources[1].wasm, 'Expected one Web and one WASM guest');
  const build = await page.locator('script[type="module"][src]').first().getAttribute('src');
  const clockStepMs = await page.evaluate(() => {
    let before = performance.now(), step = Infinity;
    for (let i = 0; i < 100000; i++) {
      const now = performance.now();
      if (now > before) step = Math.min(step, now - before);
      before = now;
    }
    return step;
  });
  const parity = await page.evaluate(workbench, { kinds, config, compare: true });
  assert(parity.peak > 0.01 && parity.maxError <= 1e-6, JSON.stringify(parity));
  console.log('Stereo preflight', parity);
  await check();
  await page.close();

  const trials = [];
  for (let pair = 0; pair < pairs; pair++) {
    for (let i = 0; i < counts.length; i++) {
      const count = counts[(pair + i) % counts.length];
      const order = (pair + counts.indexOf(count)) % 2 ? kinds.slice().reverse() : kinds;
      for (const kind of order) {
        const start = counters();
        const { page, check } = await emptyStudio(browser, origin);
        assert.equal(await page.locator('script[type="module"][src]').first().getAttribute('src'), build, 'Studio changed mid-run');
        const timing = await page.evaluate(workbench, { kinds: Array(count).fill(kind), config });
        const production = await scene(page, kind, count);
        await check();
        await page.close();
        trials.push({ pair, kind, count, ...timing, ...production, busyPct: busyPct(start), load1m: loadavg()[0] });
        console.log('pair', pair + 1, kind, '×', count, 'round', timing.roundMs.toFixed(3), 'ms, export',
          production.exportMs.toFixed(1), 'ms, XRUNs', production.liveXruns);
      }
    }
  }

  for (const count of counts) {
    const hashes = trials.filter(t => t.count === count).map(t => t.pcmSha256);
    assert.equal(new Set(hashes).size, 1, `Export varied across guests or repeats at ${count} instances`);
  }
  const results = summary(trials);
  console.table(results);
  const host = { os: platform(), release: release(), arch: arch(), cpu: cpus()[0].model, logicalCpus: cpus().length,
    node: process.version, chromium: browser.version(), launchOptions, sink: 'none', clockStepMs, baseline };
  const report = { host, build, config, pairs, artifacts: Object.fromEntries(kinds.map((kind, i) => [kind, artifacts[i]])),
    parity, results, webTimeOverWasmTime: paired(trials), trials };
  mkdirSync('bench-results', { recursive: true });
  const path = quick ? 'bench-results/wasm-quick.json' : 'bench-results/wasm.json';
  // Keep the per-trial records for review, suppress floating-point timer noise.
  const clean = (_, v) => typeof v === 'number' && Math.abs(v) > 0.0001 ? Number(v.toFixed(6)) : v;
  // One line per trial keeps the checked-in sample easy to diff.
  const json = x => JSON.stringify(x, clean);
  const rows = Object.entries(report).map(([key, value]) => {
    const body = Array.isArray(value) ? '[\n    ' + value.map(json).join(',\n    ') + '\n  ]' : json(value);
    return '  ' + json(key) + ': ' + body;
  });
  writeFileSync(path, '{\n' + rows.join(',\n') + '\n}\n');
  console.log('Wrote', path);
});
