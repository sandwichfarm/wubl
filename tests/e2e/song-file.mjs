// Headless e2e: a song travels with what it uses from this browser profile. Never opens a visible window.
//
// Profile A writes two modules (FUZZSAW, an instrument, and SOFTLP, an effect), puts them on track 1, imports a
// sample onto an empty track as an audio clip, gives it a licence and saves the song file with ⌘⇧S: the download is a .wubl.zip
// with the modules and the sample inside. Profile B (empty, a fresh browser profile) opens the project JSON alone,
// the old way: both modules stay stopped ("module bytes are not on this machine") and the audio clip is silent.
// Profile C (empty too) opens the zip: both modules are kept, run, join the LOAD list and play; the sample is kept
// with its name and licence and the clip plays; the song is a project in PROJECTS. Profile D opens a zip whose
// sample was changed: it is refused and the song on screen stays.
//
//   node tests/e2e/song-file.mjs                (expects apps/studio/dist to be built; WUBL_PORT overrides 4317)
//   WUBL_SHOTS=1 node tests/e2e/song-file.mjs   also writes docs/song-file/*.png
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { FUZZSAW, SOFTLP } from './fixtures/modules.mjs';
import { DEVICE_RUNTIME } from '../../apps/studio/src/generated/device-runtime.ts';
import { wrapModule } from '../../apps/studio/src/module-source.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
// fflate is the studio's dependency, not the root's.
const { strFromU8, unzipSync, zipSync } = createRequire(join(root, 'apps/studio/package.json'))('fflate');
const shots = process.env.WUBL_SHOTS === '1';
const SHOTS = join(root, 'docs/song-file');
const OUT = join(root, 'test-results/song-file');
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shot = async (page, name) => { if (shots) { await mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };
const sha = (b) => createHash('sha256').update(b).digest('hex');

/** 16-bit mono 44.1 kHz WAV: four decaying 220 Hz hits over two seconds (the studio resamples it to 48 kHz f32). */
function wav(seconds = 2, rate = 44100, hits = 4) {
  const n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  const every = Math.floor(n / hits);
  for (let i = 0; i < n; i++) { const t = (i % every) / rate; b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / rate) * Math.exp(-t * 18) * 20000), 44 + i * 2); }
  return b;
}

/** A WAV's format and the offset and length of its data chunk, walking the chunks. */
function wavChunks(b) {
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  const out = { riff: buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WAVE' };
  for (let o = 12; o + 8 <= buf.length;) {
    const id = buf.toString('latin1', o, o + 4), size = buf.readUInt32LE(o + 4);
    if (id === 'fmt ') out.fmt = { format: buf.readUInt16LE(o + 8), channels: buf.readUInt16LE(o + 10), rate: buf.readUInt32LE(o + 12), bits: buf.readUInt16LE(o + 22) };
    if (id === 'data') { out.data = { offset: o + 8, size }; break; }
    o += 8 + size + (size & 1);
  }
  return out;
}

async function profile(browser, url, query = '') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${url}${query}`);
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length > 0 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  await page.evaluate(() => {
    const s = window.__wubl;
    window.__t = {
      /** One track's render of a clip row (the track alone, after its effects): its peak and the sum of |x|, to tell renders apart. */
      async trackRender(track, row) {
        const c = s.project.tracks[track].slots[row];
        const bars = Math.max(1, Math.ceil(c.lengthTicks / 3840));
        const r = await s.studio.renderBuffers([{ row, bars }], 0, [{ only: new Set([track]), tap: 'post-fx' }]);
        let peak = 0, sum = 0; for (const x of r.pcm[0]) { peak = Math.max(peak, Math.abs(x)); sum += Math.abs(x); }
        return { peak, sum };
      },
      /** Whether the sampler on a track was sent a sample. */
      received(track, id) { return [...s.studio.devices.values()].some((d) => d.info.kind === 'sampler' && d.info.track === track && d.sent.has(id)); },
    };
  });
  return { context, page, errors };
}

/** Open a song file through FILE → Open (the hidden file input). */
async function openFile(page, path) {
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles(path);
}

/** Wait for a flash that matches and return it (flashes last 2.5 s). */
async function flashOf(page, re) {
  await page.waitForFunction((re) => new RegExp(re).test(window.__wubl.status), re.source, { timeout: 20000 }).catch(() => {});
  return page.evaluate(() => window.__wubl.status);
}

/** The names in PROJECTS (⌘O), the panel left open. */
async function projectNames(page) {
  await page.keyboard.press('Meta+o');
  await page.waitForSelector('.projects');
  await page.waitForTimeout(300);
  return page.$$eval('.projects tr[data-project]', (els) => els.map((e) => e.getAttribute('data-project')));
}

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  await mkdir(OUT, { recursive: true });

  // A: write two modules, put them on track 1, import a sample onto an empty track, save.
  const a = await profile(browser, url, '?starter');
  const fuzz = wrapModule('FUZZSAW', FUZZSAW, DEVICE_RUNTIME);
  const lp = wrapModule('SOFTLP', SOFTLP, DEVICE_RUNTIME);
  const put = await a.page.evaluate(async ([fuzz, lp]) => {
    const s = window.__wubl;
    s.edit((p) => ({ ...p, name: 'night bus' }));
    const r1 = await s.loadBytes(fuzz, { title: 'FUZZSAW', track: 0, source: 'fuzzsaw' });
    const r2 = await s.loadBytes(lp, { title: 'SOFTLP', track: 0 });
    return [r1, r2];
  }, [fuzz, lp]);
  check('A: both modules written and placed', put.every((r) => r.ok), JSON.stringify(put.map((r) => r.ok ? r.kind.slice(0, 15) : r.reason)));
  const kinds = put.map((r) => r.kind);
  await a.page.waitForFunction((kinds) => kinds.every((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming')), kinds, { timeout: 20000 });

  const imp = await a.page.evaluate(async (b64) => {
    const s = window.__wubl;
    const E = s.project.tracks.findIndex((t) => !t.instrument && t.slots.every((c) => !c));
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
    const r = await s.importSampleBytes(bytes, 'tram-hits.wav', { track: E, slot: 0 });
    const d = r.ok ? await s.describeSample(r.sample, { license: 'cc0', tags: ['field recording'] }) : null;
    return { E, r, described: d?.ok ?? false, audio: r.ok ? s.project.tracks[r.track].slots[r.slot]?.audio ?? null : null };
  }, wav().toString('base64'));
  const E = imp.r.track;
  const sampleId = imp.r.sample;
  check('A: the sample is imported as an audio clip on an empty track', imp.r.ok && E === imp.E && imp.audio?.sample === sampleId && /^sha256:[0-9a-f]{64}$/.test(sampleId ?? ''), JSON.stringify(imp.r).slice(0, 160));
  check('A: the sample gets a licence and a tag', imp.described);
  await a.page.waitForFunction(([E, id]) => window.__t.received(E, id), [E, sampleId], { timeout: 15000 }).catch(() => {});
  const aRender = await a.page.evaluate((E) => window.__t.trackRender(E, 0), E);
  check('A: the audio clip plays here', aRender.peak > 0.05, `peak ${aRender.peak.toFixed(3)}`);
  // The stored PCM, read back from the sample store, and its hash.
  const stored = await a.page.evaluate(async (id) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('wubl-samples'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const rec = await new Promise((res) => { const r = db.transaction('bytes').objectStore('bytes').get(id); r.onsuccess = () => res(r.result); });
    db.close();
    const pcm = rec?.pcm;
    if (!pcm) return null;
    const u8 = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    let bin = ''; for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return btoa(bin);
  }, sampleId);
  const storedPcm = Buffer.from(stored ?? '', 'base64');
  check('A: the stored PCM hashes to the sample id', storedPcm.length > 0 && `sha256:${sha(storedPcm)}` === sampleId, `${storedPcm.length} bytes`);

  const json = await a.page.evaluate(() => JSON.stringify(window.__wubl.project));
  const save = async () => {
    await a.page.evaluate(() => { window.__wubl.status = ''; });
    const dl = a.page.waitForEvent('download');
    await a.page.keyboard.press('Meta+Shift+s');
    const download = await dl;
    return { download, flash: await flashOf(a.page, /^saved /) };
  };
  // Track 1 selected, so the PARAMS pane shows both modules.
  await a.page.evaluate(() => window.__wubl.select({ track: 0, scene: 0 }));
  await a.page.waitForTimeout(200);
  const { download, flash } = await save();
  const zipPath = join(OUT, 'night-bus.wubl.zip');
  await download.saveAs(zipPath);
  check('A: ⌘⇧S downloads a .wubl.zip', download.suggestedFilename() === 'night-bus.wubl.zip', download.suggestedFilename());
  check('A: the flash counts modules and samples', flash === 'saved night-bus.wubl.zip with 2 modules and 1 sample', flash);
  await shot(a.page, 'save-zip');
  // Saved again with the audio clip selected: its wave and the BROWSER's SAMPLES list beside the flash.
  await a.page.evaluate((E) => { const s = window.__wubl; s.select({ track: E, scene: 0 }); s.setLayout((l) => ({ ...l, left: { ...l.left, open: true }, centre: { view: 'groove' }, bottom: { ...l.bottom, open: true, view: 'wave' } })); }, E);
  await a.page.waitForTimeout(400);
  const again = await save();
  check('A: saving again says the same', again.flash === flash, again.flash);
  await shot(a.page, 'save-zip-samples');

  const files = unzipSync(new Uint8Array(await readFile(zipPath)));
  const names = Object.keys(files).sort();
  console.log(`      zip: ${names.join(', ')}`);
  check('A: the zip holds the project and both modules', names.includes('project.json') && names.includes('modules.json') && kinds.every((k) => names.includes(`modules/${k.slice(7)}.html`)));
  check('A: the modules in the zip are the bytes written', strFromU8(files[`modules/${kinds[0].slice(7)}.html`]) === fuzz);
  const meta = JSON.parse(strFromU8(files['modules.json']));
  check('A: modules.json keeps titles and source', meta[kinds[0]]?.title === 'FUZZSAW' && meta[kinds[0]]?.source === 'fuzzsaw', JSON.stringify(meta[kinds[0]]));
  const wavName = `samples/${sampleId.slice(7)}.wav`;
  check('A: the zip holds the sample and samples.json', names.includes(wavName) && names.includes('samples.json') && names.filter((n) => n.startsWith('samples/')).length === 1, names.filter((n) => n.startsWith('samples')).join(', '));
  const w = files[wavName] ? wavChunks(files[wavName]) : {};
  check('A: the sample is a 32-bit float stereo 48 kHz WAV', w.riff && w.fmt?.format === 3 && w.fmt.channels === 2 && w.fmt.rate === 48000 && w.fmt.bits === 32, JSON.stringify(w.fmt));
  const data = w.data ? Buffer.from(files[wavName].subarray(w.data.offset, w.data.offset + w.data.size)) : Buffer.alloc(0);
  check('A: the WAV\'s PCM hashes to the sample id (its file name)', data.length > 0 && sha(data) === sampleId.slice(7));
  check('A: the WAV\'s PCM is the stored sample, byte for byte', data.length === storedPcm.length && data.equals(storedPcm), `${data.length} vs ${storedPcm.length} bytes`);
  const smeta = JSON.parse(strFromU8(files['samples.json'] ?? new Uint8Array()) || '{}');
  check('A: samples.json keeps the name and the licence', smeta[sampleId]?.name === 'tram-hits.wav' && smeta[sampleId]?.about?.license === 'cc0' && smeta[sampleId]?.about?.tags?.includes('field recording'), JSON.stringify(smeta[sampleId]));
  const pj = JSON.parse(strFromU8(files['project.json']));
  check('A: project.json\'s audio clip refers to that sample', pj.tracks[E]?.slots[0]?.audio?.sample === sampleId);
  check('A: no page errors', a.errors.length === 0, a.errors.slice(0, 2).join(' | '));
  await a.context.close();

  // B: a fresh profile opens the project JSON alone (what Save wrote before): the modules can't run, the clip is silent.
  const jsonPath = join(OUT, 'night-bus.wubl.json');
  await writeFile(jsonPath, json);
  const b = await profile(browser, url);
  await openFile(b.page, jsonPath);
  await b.page.waitForFunction((kinds) => kinds.every((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'stopped')), kinds, { timeout: 20000 });
  const bErr = await b.page.evaluate((k) => window.__wubl.devices.find((d) => d.kind === k)?.error, kinds[0]);
  check('B: JSON alone in a fresh profile leaves the modules stopped', /not on this machine/.test(bErr ?? ''), bErr);
  await b.page.waitForFunction((E) => window.__wubl.devices.some((d) => d.kind === 'sampler' && d.track === E && d.status === 'streaming'), E, { timeout: 15000 }).catch(() => {});
  const bState = await b.page.evaluate(([E, id]) => ({ clip: window.__wubl.project.tracks[E]?.slots[0]?.audio?.sample, listed: window.__wubl.samples.some((x) => x.id === id) }), [E, sampleId]);
  check('B: the audio clip is there but its sample is not', bState.clip === sampleId && !bState.listed, JSON.stringify(bState));
  check('B: the sampler on the audio track was sent nothing', !(await b.page.evaluate(([E, id]) => window.__t.received(E, id), [E, sampleId])));
  const bRender = await b.page.evaluate((E) => window.__t.trackRender(E, 0), E);
  check('B: the audio clip renders silent', bRender.peak < 1e-4, `peak ${bRender.peak.toFixed(5)}`);
  await b.page.evaluate((E) => { const s = window.__wubl; s.select({ track: E, scene: 0 }); s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: 'wave' } })); }, E);
  const miss = await b.page.locator('[data-wave] .miss').innerText({ timeout: 5000 }).catch(() => '');
  check('B: WAVE says the sample is not in this browser', /not in this browser/.test(miss), miss);
  await b.page.evaluate(() => { const s = window.__wubl; s.select({ track: 0, scene: 0 }); s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, view: null } })); });
  await b.page.waitForTimeout(300);
  await shot(b.page, 'open-json-fresh-profile');
  await b.context.close();

  // C: a fresh profile opens the zip: the modules and the sample come with it.
  const c = await profile(browser, url);
  const before = await c.page.evaluate(() => window.__wubl.project.name);
  // PROJECTS opened once: the song on screen becomes a project, which opening the file must leave as it is.
  await projectNames(c.page);
  await c.page.keyboard.press('Escape');
  await c.page.waitForSelector('.projects', { state: 'detached' });
  const openBefore = await c.page.evaluate(() => localStorage.getItem('wubl.openProject'));
  // FILE names the formats it opens.
  await c.page.getByRole('button', { name: /^FILE/ }).click();
  await c.page.getByRole('menuitem', { name: /^Import/ }).click();
  const openItem = c.page.getByText('Song file (.wubl.zip, .wubl.json)…');
  check('C: FILE › Import offers to open a .wubl.zip', await openItem.isVisible().catch(() => false));
  await shot(c.page, 'file-menu-open');
  await c.page.keyboard.press('Escape');
  // The view for the screenshot, set before opening so it is taken while the flash is up.
  await c.page.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, left: { ...l.left, open: true }, centre: { view: 'groove' }, bottom: { ...l.bottom, open: true, view: 'wave' } })));
  await openFile(c.page, zipPath);
  const cFlash = await flashOf(c.page, /^opened /);
  check('C: the flash counts modules and samples', cFlash === 'opened night bus as a new project with 2 modules and 1 sample', cFlash);
  // The screenshot first, while the flash is up: the audio clip selected (its wave below), the sample in the BROWSER.
  const t0 = Date.now();
  await c.page.evaluate((E) => window.__wubl.select({ track: E, scene: 0 }), E);
  await c.page.waitForFunction((id) => window.__wubl.samples.some((x) => x.id === id), sampleId, { timeout: 10000 }).catch(() => {});
  await c.page.waitForTimeout(300);
  const cNow = await c.page.evaluate(() => window.__wubl.status);
  check('C: the flash is still up for the screenshot', cNow === cFlash, `${Date.now() - t0} ms after it: ${cNow}`);
  await shot(c.page, 'open-zip-samples');
  await c.page.waitForFunction((kinds) => kinds.every((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming')), kinds, { timeout: 20000 });
  const cState = await c.page.evaluate(([kinds, id]) => {
    const s = window.__wubl;
    return {
      name: s.project.name,
      hello: kinds.map((k) => s.devices.find((d) => d.kind === k)?.hello?.name),
      loaded: kinds.map((k) => s.loaded.find((m) => m.address === k)),
      sample: s.samples.find((x) => x.id === id) ?? null,
    };
  }, [kinds, sampleId]);
  check('C: the zip opens in a fresh profile', cState.name === 'night bus', cState.name);
  check('C: both modules run', cState.hello.join() === 'FUZZSAW,SOFTLP', cState.hello.join());
  check('C: both join the LOAD list with their role', cState.loaded[0]?.role === 'instrument' && cState.loaded[1]?.role === 'effect', JSON.stringify(cState.loaded.map((m) => m?.role)));
  check('C: the sample is in the sample store with its name and licence', cState.sample?.name === 'tram-hits.wav' && cState.sample?.about?.license === 'cc0' && cState.sample?.about?.tags?.includes('field recording'), JSON.stringify(cState.sample && { name: cState.sample.name, about: cState.sample.about }));
  const listed = await c.page.locator('.left, [data-pane="left"], body').first().innerText().catch(() => '');
  check('C: the BROWSER lists the sample', /tram-hits/i.test(listed));
  // They play: a note on track 1 reaches the master meter.
  const peak = await c.page.evaluate(async () => {
    const s = window.__wubl;
    s.pick(0);
    let max = 0;
    s.noteOn(48, 0.9);
    for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 20)); max = Math.max(max, ...s.meters.master); }
    s.noteOff(48);
    return max;
  });
  check('C: FUZZSAW from the zip makes sound', peak > 0.01, peak.toFixed(3));
  await c.page.waitForFunction(([E, id]) => window.__t.received(E, id), [E, sampleId], { timeout: 15000 }).catch(() => {});
  check('C: the sampler on the audio track got the sample', await c.page.evaluate(([E, id]) => window.__t.received(E, id), [E, sampleId]));
  const cRender = await c.page.evaluate((E) => window.__t.trackRender(E, 0), E);
  check('C: the audio clip from the zip plays as it did in A', cRender.peak > 0.05 && Math.abs(cRender.sum - aRender.sum) < 1e-3 * aRender.sum, `peak ${cRender.peak.toFixed(3)} sum |x| ${cRender.sum.toFixed(1)}, ${aRender.sum.toFixed(1)} in A`);
  // Track 1 with its modules, the bottom pane back to AUTO (its notes).
  await c.page.evaluate(() => { const s = window.__wubl; s.select({ track: 0, scene: 0 }); s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, view: null } })); });
  await c.page.waitForTimeout(300);
  await shot(c.page, 'open-zip-fresh-profile');
  const openAfter = await c.page.evaluate(() => localStorage.getItem('wubl.openProject'));
  check('C: opening the file made it the open project', !!openBefore && !!openAfter && openAfter !== openBefore, `${openBefore} → ${openAfter}`);
  // PROJECTS lists the song once, beside the song that was open before.
  const listedProjects = await projectNames(c.page);
  check('C: the song is a project in PROJECTS, beside the one open before', listedProjects.filter((n) => n === 'night bus').length === 1 && listedProjects.includes(before) && listedProjects.length === 2, listedProjects.join(', '));
  await c.page.click('.projects [data-project="night bus"]').catch(() => {});
  await c.page.waitForTimeout(200);
  await shot(c.page, 'open-zip-projects');
  await c.page.keyboard.press('Escape');
  check('C: no page errors', c.errors.length === 0, c.errors.slice(0, 2).join(' | '));
  await c.context.close();

  // D: a zip whose sample was changed after saving is refused; the song on screen stays.
  const tampered = { ...files, [wavName]: new Uint8Array(files[wavName]) };
  tampered[wavName][w.data.offset + Math.floor(w.data.size / 2)] ^= 0x40;
  const badPath = join(OUT, 'night-bus-tampered.wubl.zip');
  await writeFile(badPath, zipSync(tampered));
  const d = await profile(browser, url, '?starter');
  const dBefore = await d.page.evaluate(() => ({ name: window.__wubl.project.name, json: JSON.stringify(window.__wubl.project) }));
  await openFile(d.page, badPath);
  const dFlash = await flashOf(d.page, /does not match/);
  check('D: a changed sample is refused with a clear message', dFlash === `sample ${sampleId.slice(7, 15)} does not match its hash: the file was changed`, dFlash);
  await d.page.waitForTimeout(300);
  const dAfter = await d.page.evaluate((id) => ({ name: window.__wubl.project.name, json: JSON.stringify(window.__wubl.project), listed: window.__wubl.samples.some((x) => x.id === id) }), sampleId);
  check('D: the song on screen stays as it was', dAfter.name === dBefore.name && dAfter.json === dBefore.json, `${dBefore.name} → ${dAfter.name}`);
  check('D: nothing from the file is kept', !dAfter.listed);
  const dProjects = await projectNames(d.page);
  check('D: no project is made for it', !dProjects.includes('night bus'), dProjects.join(', '));
  await d.page.keyboard.press('Escape');
  check('D: no page errors', d.errors.length === 0, d.errors.slice(0, 2).join(' | '));
  await d.context.close();
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
