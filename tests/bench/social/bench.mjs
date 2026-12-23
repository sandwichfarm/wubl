// Does the music survive DISCOVER? Loops the busiest eight bars of the demo song (eight tracks, 16 modules) in a headless studio, uses the social features on top of a
// local Nostr network (world.mjs), and counts what the listener loses:
//   lost     ms of music the mixer did not have when it was due (the worst track; the worklet's own starved count)
//   longest  the longest single stretch the studio's main thread was busy, ms; blocked: all of it past 50 ms per task
//   sockets  relay sockets opened by the page's main thread
// It uses only what every studio build exposes, so an older build can be measured the same way:
//   node tests/bench/social/bench.mjs before=/path/to/other/checkout after=. [--reps 3] [--only follows] [--profile dir] [--json file]
// Each checkout needs node_modules and `node scripts/build-devices.mjs`; its `--mode e2e` studio is built here unless
// --no-build. Headless only; nothing leaves 127.0.0.1. The audio lead is locked at 40 ms (a fresh studio's), because it
// otherwise grows after every dropout and hides the next one. Run it on a quiet machine: a control that drops audio is void.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, loadavg } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { nsecEncode } from 'nostr-tools/nip19';
import { publishReserved } from '../../e2e/fixtures/publish-licence.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2), flag = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args[i + 1]; };
const builds = args.filter((a) => /^[a-z]+=/.test(a)).map((a) => { const [name, ...p] = a.split('='); return { name, root: resolve(p.join('=')) }; });
const REPS = Number(flag('reps', 3)), ONLY = flag('only', '').split(',').filter(Boolean), PROFILE = flag('profile', ''), OUT = 'node_modules/.bench-social';
const SHOTS = flag('shots', '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!args.includes('--no-build')) for (const b of builds) {
  const r = spawnSync('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'build', '--mode', 'e2e', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'error'], { cwd: b.root, stdio: 'inherit' });
  if (r.status) process.exit(1);
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const serve = (b) => new Promise((ok) => {
  const dir = join(b.root, 'apps/studio', OUT);
  const s = createServer((q, a) => {
    const p = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = join(dir, p === '/' ? 'index.html' : p);
    try { if (!f.startsWith(dir)) throw 0; const body = readFileSync(f); a.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' }); a.end(body); } catch { a.writeHead(404); a.end(); }
  }).listen(0, '127.0.0.1', () => { b.url = `http://127.0.0.1:${s.address().port}/`; ok(s); });
});
const servers = await Promise.all(builds.map(serve));
let world;
/** A new network for every run: what an earlier run published or uploaded would spare the next one the work. Same seed, same data. */
async function freshWorld() {
  if (world && world.exitCode === null && world.signalCode === null) { const gone = new Promise((ok) => world.once('exit', ok)); world.kill(); await gone; }
  const w = world = spawn(process.execPath, [join(here, 'world.mjs'), flag('world', '{}')], { stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
  return JSON.parse(await new Promise((ok, no) => { let s = ''; w.stdout.on('data', (d) => { s += d; if (s.includes('\n')) ok(s); }); w.once('exit', () => no(new Error('the relay world did not start'))); }));
}
let net = await freshWorld();
console.log(`world: ${net.relays} relays, ${net.follows} follows with ${net.contacts} contacts each, ${net.items} wubl items, ${net.events} events`);

const PROBE = () => {
  if (window !== window.top) return;
  const p = window.__probe = { long: [], sockets: 0 };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) p.long.push({ at: e.startTime, ms: e.duration }); }).observe({ type: 'longtask', buffered: true });
  window.WebSocket = class extends window.WebSocket { constructor(...a) { super(...a); p.sockets++; } };
};
// Count starvation only in sessions that keep playing. The default mix
// export intentionally stops transport while it renders the whole song.
function watchPlayback() {
  const { studio } = window.__wubl, probe = window.__probe;
  probe.playing = () => studio.scheduler.playing && !studio.exporting && studio.audio.running;
  const observe = () => {
    if (!probe.playing()) {
      probe.stopped = performance.now();
      return;
    }
    requestAnimationFrame(observe);
  };
  observe();
}
async function playbackMark(page) {
  return page.evaluate(() => {
    const s = window.__wubl.studio, probe = window.__probe;
    if (probe.stopped !== undefined || !probe.playing()) {
      throw new Error('Social trial stopped playing');
    }
    return { t: performance.now(), starved: [...s.meters.starved], sockets: probe.sockets };
  });
}

async function sampleResult(page) {
  const note = page.locator('[data-nostr-discover-note]', { hasText: /added|could not|failed/i });
  await note.waitFor({ timeout: 90000 });
  const title = await note.innerText();
  if (title !== 'added take.wav to your samples' || await note.evaluate(n => n.classList.contains('bad'))) {
    throw new Error(`Sample download failed: ${title}`);
  }
  return title;
}

async function run(b, rep) {
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(PROBE);
  await ctx.addInitScript((s) => { try { if (!localStorage.getItem(s.key)) localStorage.setItem(s.key, s.value); } catch { /* sandboxed frames */ } },
    { key: `wubl:nostr:settings:${net.owner.pk}`, value: JSON.stringify({ version: 1, values: { relays: net.boot, lookupRelays: [], allowPrivateHints: true } }) });
  const page = await ctx.newPage(), out = [];
  page.on('pageerror', (e) => console.log(`  page error: ${String(e).slice(0, 160)}`));
  const cdp = await ctx.newCDPSession(page);
  const step = async (name, fn) => {
    if (ONLY.length && !ONLY.some((o) => name.includes(o))) { if (name === 'sign in') await fn(true); return; }
    if (PROFILE) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start'); }
    // Nothing left over from the step before, or from the studio measuring a new sample, counts here.
    if (name !== 'discover: browse rows') await page.waitForFunction(() => { const l = window.__probe.long.at(-1); return performance.now() - (l ? l.at + l.ms : 0) > 1500; }, null, { timeout: 60000, polling: 100 });
    const a = await playbackMark(page), note = await fn(false) ?? '', z = await playbackMark(page);
    if (PROFILE) writeFileSync(join(PROFILE, `${b.name}-${name.replace(/\W+/g, '-')}.cpuprofile`), JSON.stringify((await cdp.send('Profiler.stop')).profile));
    if (SHOTS && rep === 1) await page.screenshot({ path: join(SHOTS, `${b.name}-${name.replace(/\W+/g, '-')}.png`) });
    const long = (await page.evaluate(() => window.__probe.long)).filter((l) => l.at + l.ms >= a.t && l.at <= z.t);
    const r = { build: b.name, rep, step: name, seconds: (z.t - a.t) / 1000, lost: Math.round(Math.max(...z.starved.map((v, i) => v - a.starved[i])) * 128 / 48), longest: Math.round(Math.max(0, ...long.map((l) => l.ms))),
      blocked: Math.round(long.reduce((n, l) => n + l.ms - 50, 0)), sockets: z.sockets - a.sockets, note };
    out.push(r);
    console.log(`${b.name.padEnd(7)} #${rep} ${name.padEnd(26)} ${r.seconds.toFixed(0).padStart(3)} s  lost ${String(r.lost).padStart(6)} ms  longest ${String(r.longest).padStart(5)} ms  blocked ${String(r.blocked).padStart(6)} ms  sockets ${String(r.sockets).padStart(3)}  ${note}`);
  };
  try {
    await page.goto(b.url);
    await page.waitForFunction(() => window.__wubl?.devices.length >= 16 && window.__wubl.devices.every((d) => d.status === 'streaming') && !!window.__wublE2E, null, { timeout: 60000 });
    await page.mouse.click(700, 450);
    await page.evaluate(() => { const w = window.__wubl; w.studio.horizonLock = 40; w.setLoop(() => ({ startTick: 56 * 3840, endTick: 64 * 3840, on: true })); w.seek(56 * 3840); if (!w.playing) w.togglePlay(); });
    await page.waitForFunction(() => window.__wubl.studio.meters.master[0] > 0.01, null, { timeout: 20000 });
    await sleep(3000);
    await page.evaluate(watchPlayback);
    const tab = async (id, secs) => {
      const t = Date.now();
      await page.locator(`[data-nostr-discover-source="${id}"]`).click({ timeout: 60000 });
      await page.waitForFunction((id) => document.querySelector('[data-nostr-discover]')?.dataset.source === id && !!document.querySelector('[data-nostr-discover-row]'), id, { timeout: 60000, polling: 100 });
      const first = Date.now() - t;
      await sleep(Math.max(0, secs * 1000 - (Date.now() - t)));
      return `first row ${(first / 1000).toFixed(1)} s, ${await page.locator('[data-nostr-discover-progress]').innerText().then((s) => s.replace(/\s+/g, ' ').slice(0, 70))}; ${await page.evaluate(() => document.querySelector('[data-nostr-discover] .rows')?.dataset.count ?? document.querySelectorAll('[data-nostr-discover-row]').length)} rows`;
    };
    await step('nothing (control)', async (skip) => { if (!skip) await sleep(15000); });
    await step('sign in', async () => {
      await page.locator('[data-nostr-signin-open]').first().click();
      await page.locator('[data-nostr-adapter="key"]').click();
      await page.locator('[data-nostr-field="key"]').fill(nsecEncode(Uint8Array.from(Buffer.from(net.owner.sk, 'hex'))));
      for (const f of ['password', 'confirm']) await page.locator(`[data-nostr-field="${f}"]`).fill('correct horse battery');
      await page.locator('[data-nostr-action="save"]').click();
      await page.locator('[data-nostr-account]').waitFor({ timeout: 60000 });
      await page.waitForFunction(() => document.querySelector('[data-nostr-account]')?.textContent?.includes('tester'), null, { timeout: 60000 });
      await page.locator('[data-nostr-close]').first().click();
    });
    await step('discover: follows', async () => { await page.keyboard.press('Meta+Shift+D'); await page.locator('[data-nostr-discover]').waitFor({ timeout: 60000 }); return tab('following', 20); });
    await step('discover: their follows', () => tab('network', 25));
    await step('discover: global', () => tab('global', 25));
    await step('discover: browse rows', async () => { await page.locator('[data-nostr-discover]').focus(); for (let i = 0; i < 24; i++) { await page.keyboard.press('ArrowDown'); await sleep(250); } });
    await step('discover: filter by kind', async () => { for (const k of ['modules', 'presets', 'everything', 'modules', 'everything']) { await page.locator(`[data-nostr-discover-kind="${k}"]`).click({ timeout: 60000 }); await sleep(1000); } });
    if (await page.locator('[data-nostr-discover]').isVisible()) { await page.locator('[data-nostr-discover]').focus(); await page.keyboard.press('Escape'); }
    // Two minutes of recorded audio: about 46 MB to encode, hash and upload, like one long take.
    const placed = await page.evaluate(async () => {
      const track = window.__wubl.addTrack({ name: 'TAKE' });
      return track === null ? { ok: false, reason: 'no new track' } : window.__wublE2E.addSample({ name: 'take.wav', seconds: 120, track, slot: 0 });
    });
    if (!placed.ok) throw new Error(`the sample was not placed: ${placed.reason}`);
    await page.waitForFunction(() => window.__wubl.devices.every((d) => d.status === 'streaming') && window.__wubl.playing, null, { timeout: 30000 });
    await step('publish the song', async () => {
      await page.evaluate(() => window.__wublE2E.replan());
      await page.keyboard.press('Meta+Shift+P');
      await page.locator('[data-publish-mix-tick]').uncheck();
      await page.locator('[data-nostr-publish-row="mix"][data-nostr-state="off"]').waitFor();
      await publishReserved(page);
      const sign = page.locator('[data-nostr-sign]'), toast = page.locator('[data-nostr-sign-toast-open]');
      await sign.or(toast).first().waitFor({ timeout: 60000 });
      if (await toast.isVisible()) await toast.click();
      await sign.click();
      await page.waitForFunction(() => window.__wublE2E.planRows().filter((r) => r.kind === 'sample' || r.kind === 'song').map((r) => r.state).join() === 'published,published', null, { timeout: 90000 }).catch(async (e) => { console.log(await page.evaluate(() => JSON.stringify(window.__wublE2E.planRows().map((r) => `${r.kind} ${r.state}`)) + [...document.querySelectorAll('[role=dialog]')].map((d) => d.innerText.replace(/\s+/g, ' ').slice(0, 500)).join(' || '))); throw e; });
      await sleep(1000);
    });
    await page.getByRole('button', { name: /^(HIDE|CLOSE|DONE)/i }).last().click();
    await step('open a shared sample', async () => {
      // As on another computer: the sample is not held here, so it is fetched and checked.
      await page.evaluate(() => new Promise((ok) => { const r = indexedDB.open('wubl-samples'); r.onsuccess = () => { const t = r.result.transaction('bytes', 'readwrite'); t.objectStore('bytes').clear(); t.oncomplete = () => ok(); }; }));
      if (!await page.locator('[data-nostr-discover]').isVisible()) await page.evaluate(() => document.querySelector('[data-nostr-discover-open]').click());
      await page.locator('[data-nostr-discover-source="global"]').click();
      await page.locator('[data-nostr-discover-kind="samples"]').click();
      await page.locator('[data-nostr-discover-row][data-kind="samples"]').first().click({ timeout: 60000 });
      await page.locator('button[data-nostr-discover-open]', { hasText: 'SAMPLES' }).click({ timeout: 60000 });
      return sampleResult(page);
    });
  } finally { await browser.close(); }
  return out;
}
const results = [];
try {
  for (let rep = 1; rep <= REPS; rep++) for (const b of rep % 2 ? builds : [...builds].reverse()) {
    // Other work on the machine drops audio too. Wait for it to end, and do a run again if the music alone lost any.
    for (let attempt = 1; ; attempt++) {
      for (let i = 0; i < 36 && loadavg()[0] > availableParallelism() / 2; i++) await sleep(5000);
      console.log(`-- ${b.name} #${rep}, load ${loadavg()[0].toFixed(1)}`);
      net = await freshWorld();
      const rs = await run(b, rep), control = rs.find((r) => r.step.startsWith('nothing'));
      if (!control?.lost || attempt === 3) { if (control?.lost) console.log(`   kept, though the control lost ${control.lost} ms`); results.push(...rs); break; }
      console.log(`   void: the control lost ${control.lost} ms`);
    }
  }
} finally { world.kill(); for (const s of servers) s.close(); }
if (flag('json', '')) writeFileSync(flag('json', ''), JSON.stringify({ net: { ...net, owner: undefined }, results }, null, 1));
const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
console.log(`\nmedian of ${REPS} | ${builds.map((b) => `${b.name}: lost / longest / blocked ms, sockets`).join(' | ')}`);
for (const s of new Set(results.map((r) => r.step))) console.log(`${s} | ${builds.map((b) => { const rs = results.filter((r) => r.step === s && r.build === b.name); return ['lost', 'longest', 'blocked', 'sockets'].map((k) => med(rs.map((r) => r[k]))).join(' / '); }).join(' | ')}`);
process.exit(0);
