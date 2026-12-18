// Module-count sweep (#109). usage: node tests/bench/sweep/sweep.mjs <N,N,...> [throttle=1] [secs=15] [modes=lock,adaptive]
// Env: DIST (studio dist to serve, default apps/studio/dist), QUERY (e.g. '?kehto=worker'), ARM/TRIAL (labels), OUT (jsonl, default test-results/sweep/sweep.jsonl).
// Rows read window.__kehtoBridge (runtimePlacement, getRuntimeWorkerStats) when the build exposes it.
// Each N gets a fresh browser. Duplicate the dense song's tracks up to the track limit, then add effects.
import { appendFileSync } from 'node:fs';
import { RING_TRACKS as MAX_TRACKS } from '../../../packages/engine/src/mix.ts';
import { launch, ready, sample, cpuDelta, OUT_DIR, threadTimes, threadDelta } from './lib.mjs';

const Ns = (process.argv[2] ?? '16').split(',').map(Number);
const throttle = Number(process.argv[3] ?? 1);
const secs = Number(process.argv[4] ?? 15);
const modes = (process.argv[5] ?? 'lock,adaptive').split(',');
const out = process.env.OUT ?? OUT_DIR + '/sweep.jsonl';
const EXTRA = ['fx-comp', 'fx-saturate', 'fx-eq', 'fx-filter', 'fx-delay', 'fx-tape'];

async function build(page, N) {
  return page.evaluate(async ({ N, EXTRA, MAX_TRACKS }) => {
    const s = window.__wubl;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const count = () => s.project.tracks.reduce((n, t) => n + (t.instrument ? 1 : 0) + t.effects.length, 0);
    const notes = [];
    // Duplicate the originals until N is reached or the build runs out of tracks.
    const base = s.project.tracks.length;
    let copy = 0;
    while (count() < N && s.project.tracks.length < MAX_TRACKS) {
      const i = copy % base; // copy original i, place it at the end
      const per = s.project.tracks[i].effects.length + 1;
      if (count() + per > N && count() + 1 < N) { /* will overshoot: still add, we report actual */ }
      if (count() + per > N + 1) break;
      const before = s.project.tracks.length;
      s.dropTrack(i, before, true);
      if (s.project.tracks.length === before) break; // DIST can point to an older build.
      copy++;
      await wait(30);
    }
    if (s.project.tracks.length >= MAX_TRACKS) {
      const before = s.project.tracks.length; s.status = '';
      s.dropTrack(0, before, true); const r1 = s.status; s.status = '';
      s.addTrack(); const r2 = s.status;
      notes.push(`MAX_TRACKS probe at ${before} tracks: duplicate -> "${r1}", addTrack -> "${r2}", tracks now ${s.project.tracks.length}`);
    }
    let round = 0;
    while (count() < N) {
      let added = false;
      for (let t = 0; t < s.project.tracks.length && count() < N; t++) {
        const tr = s.project.tracks[t];
        if (tr.effects.length >= 8) continue;
        s.addDevice(EXTRA[(round * 2 + (t % 2)) % EXTRA.length], t);
        added = true;
        await wait(20);
      }
      if (!added) { notes.push('every track has 8 effects'); break; }
      round++;
    }
    return { modules: count(), tracks: s.project.tracks.length, notes };
  }, { N, EXTRA, MAX_TRACKS });
}

async function play(page, pid, lock, secs) {
  const xBefore = await page.evaluate(() => window.__wubl.studio.xruns);
  await page.evaluate((lock) => {
    const s = window.__wubl, st = s.studio;
    s.setHorizonLock(lock);
    if (lock === null) st.horizonMs = 40;
    s.seek(56 * 3840); s.togglePlay();
  }, lock);
  await page.waitForTimeout(2000); // startup settles
  const start = await page.evaluate(() => window.__wubl.studio.xruns);
  const wa = await page.evaluate(async () => (await globalThis.__kehtoBridge?.getRuntimeWorkerStats?.()) ?? null);
  const a = sample(pid);
  const rpids = a.procs.filter((p) => p.type === 'renderer').map((p) => p.pid);
  const ta = rpids.map(threadTimes), tw = performance.now();
  const r = await page.evaluate(async (secs) => {
    const s = window.__wubl, st = s.studio, scheduler = st.scheduler;
    const tracks = s.project.tracks.filter((t) => t.instrument).length;
    const waiting = new Map(), reply = [], margin = [], hs = [];
    const next = scheduler.next, onBlock = st.onBlock;
    scheduler.next = function () { const t = performance.now(), p = next.call(this); if (p.playing) waiting.set(p.t0, { t, n: 0 }); return p; };
    st.onBlock = function (session, m) {
      const ret = onBlock.call(this, session, m);
      const row = waiting.get(m.t0);
      if (row && !st.jobs.has(session.info.track + ':' + m.t0)) {
        if (++row.n === tracks) { reply.push(performance.now() - row.t); margin.push((m.t0 - st.audibleFrame) / 48); waiting.delete(m.t0); }
      }
      return ret;
    };
    const x0 = st.xruns, f0 = st.audibleFrame, t0 = performance.now();
    let peak = 0; const xs = [];
    while (performance.now() - t0 < secs * 1000) {
      await new Promise((r) => setTimeout(r, 250));
      peak = Math.max(peak, ...st.meters.master);
      xs.push(st.xruns - x0); hs.push(st.horizonMs);
    }
    const elapsed = performance.now() - t0;
    scheduler.next = next; st.onBlock = onBlock;
    const stats = (v) => { v.sort((a, b) => a - b); const q = (n) => v[Math.max(0, Math.ceil(v.length * n) - 1)]; return { n: v.length, p05: q(0.05), median: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1) }; };
    // seconds containing at least one xrun
    const badSecs = new Set(); for (let i = 1; i < xs.length; i++) if (xs[i] > xs[i - 1]) badSecs.add(Math.floor(i / 4));
    return { elapsed, audioSec: (st.audibleFrame - f0) / 48000, xruns: st.xruns - x0, badSeconds: badSecs.size, reply: stats(reply), margin: stats(margin), expectedReplies: Math.round(elapsed / 1000 * 48000 / 512), incomplete: waiting.size,
      horizonFinal: st.horizonMs, horizonMax: Math.max(...hs), peak, lost: st.lostBlocks,
      streaming: s.devices.filter((d) => d.status === 'streaming').length, statuses: s.devices.reduce((o, d) => ((o[d.status] = (o[d.status] ?? 0) + 1), o), {}) };
  }, secs);
  const b = sample(pid);
  const ms = performance.now() - tw;
  const wb = await page.evaluate(async () => (await globalThis.__kehtoBridge?.getRuntimeWorkerStats?.()) ?? null);
  const all = rpids.map((p, i) => threadDelta(ta[i], threadTimes(p), ms));
  r.renderer = all[0];
  r.worker = wa && wb ? { busyMsPerSec: +((wb.busyMs - wa.busyMs) / (ms / 1000)).toFixed(1), msgPerSec: Math.round((wb.messages - wa.messages) / (ms / 1000)) } : null;
  r.placement = await page.evaluate(() => globalThis.__kehtoBridge?.runtimePlacement ?? 'n/a');
  r.renderers = all.map((x) => ({ main: x.mainMsPerSec, all: x.allMsPerSec }));
  await page.evaluate(() => window.__wubl.togglePlay());
  await page.waitForTimeout(500);
  r.startupXruns = start - xBefore;
  r.cpu = cpuDelta(a, b);
  return r;
}

for (const N of Ns) {
  const { page, pid, version, close, browser, errors } = await launch({ channel: process.env.CHANNEL, dist: process.env.DIST, query: process.env.QUERY ?? '' });
  try {
    await ready(page, 16);
    await page.evaluate(() => { window.__wubl.setMaster(-40); });
    const built = await build(page, N);
    let readyErr = null;
    try { await ready(page, built.modules, 90000); } catch (e) { readyErr = String(e).slice(0, 200); }
    const st = await page.evaluate(() => ({ devices: window.__wubl.devices.length, statuses: window.__wubl.devices.reduce((o, d) => ((o[d.status] = (o[d.status] ?? 0) + 1), o), {}), errors: window.__wubl.devices.filter((d) => d.error).map((d) => d.kind + ': ' + d.error).slice(0, 5), iframes: document.querySelectorAll('iframe').length, sinks: (window.__wubl.studio.host.sinks ?? []).map((k) => k.channels), kinds: window.__wubl.devices.reduce((o, d) => ((o[d.kind] = (o[d.kind] ?? 0) + 1), o), {}) }));
    if (throttle > 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
    }
    await page.waitForTimeout(1500);
    // reset the starved counters so earlier mounting noise is not counted
    for (const mode of modes) {
      const r = await play(page, pid, mode === 'lock' ? 40 : null, secs);
      const row = { arm: process.env.ARM, trial: Number(process.env.TRIAL ?? 0), N, mode, throttle, version, channel: process.env.CHANNEL ?? 'headless-shell', built, readyErr, mount: st, ...r, pageErrors: errors.slice(0, 3) };
      appendFileSync(out, JSON.stringify(row) + '\n');
      console.log(N, built.modules, built.tracks, mode, 'x' + throttle, 'xruns', r.xruns, 'badSec', r.badSeconds, 'startup', r.startupXruns, 'marginP5', r.margin.p05?.toFixed(1), 'replyP99', r.reply.p99?.toFixed(1), 'replies', r.reply.n + '/' + r.expectedReplies, 'cpu', r.cpu.pct.toFixed(0) + '%', 'renderer', r.cpu.per.renderer?.toFixed(0), 'mains', r.renderers.map((x) => x.main).join('/'), 'H', r.horizonFinal, 'Hmax', r.horizonMax, 'streaming', r.streaming, readyErr ? 'READYERR' : '');
    }
  } finally { await close(); }
}
