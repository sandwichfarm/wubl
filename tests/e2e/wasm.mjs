// pnpm build:wasm && pnpm test:wasm. Set WUBL_WASM_SHOTS to a directory for screenshots.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { bassline, openStudio, streaming, withStudio } from '../bench/wasm-studio.mjs';

await withStudio(async (browser, origin) => {
  const { page, check } = await openStudio(browser, origin, { deviceScaleFactor: 2 });
  // Workbench receives an untrusted source object. Only the bundled pin may
  // authorize a probe. Neither path should leave a hidden module behind.
  const probes = await page.evaluate(async () => {
    const s = window.__wubl;
    const src = await s.moduleBytes('acid-wasm');
    if (!src?.wasm) throw new Error('Missing WASM module. Run pnpm build:wasm first.');
    const bad = await s.studio.probeSource({ ...src, hash: '0'.repeat(64) });
    const good = await s.studio.probeSource(src, { exercise: true });
    return { bad, ok: good.ok, peak: good.peak, reason: good.reason };
  });
  assert.equal(probes.bad.ok, false, 'Workbench accepted an untrusted pin');
  assert.match(probes.bad.reason, /pin/i);
  assert(probes.ok && probes.peak > 0.01, probes.reason || 'empty probe');
  assert.equal(await page.locator('#frames [data-instance^="probe"]').count(), 0);
  const shots = process.env.WUBL_WASM_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });

  // Exercise the same Browser buttons as a musician, on two unused tracks in Starter groove.
  for (const [track, title] of [[4, 'acid'], [5, 'acid wasm']]) {
    const target = await page.evaluate(track => {
      const s = window.__wubl;
      s.track = track;
      return s.selectedTrack.name;
    }, track);
    await page.getByRole('region', { name: 'Browser' }).getByTitle('Add ' + title + ' to ' + target, { exact: true }).click();
  }
  const ids = await page.evaluate(notes => {
    const s = window.__wubl;
    s.scene = 1;
    return [4, 5].map(i => {
      s.track = i;
      s.renameTrack(i, i === 4 ? 'WEB' : 'WASM');
      s.createClip(i, 1);
      s.setClipNotes(i, 1, () => notes);
      s.renameClip('SLIDE');
      return s.selectedTrack.instrument.id;
    });
  }, bassline());
  await streaming(page, ids);
  const [web, wasm] = ids;
  assert.equal(await page.locator('#frames iframe[data-instance="' + web + '"]').count(), 1);
  const surface = page.locator('#frames [data-projection="wasm"][data-instance="' + wasm + '"]');
  assert(await surface.evaluate(el => !el.matches('iframe') && !el.querySelector('iframe') && !!el.querySelector('canvas')));

  // Compare pre-fader stems before changing either face. This includes scheduling, INC and state restoration.
  const signal = await page.evaluate(async () => {
    const s = window.__wubl;
    const outs = [4, 5].map(i => ({ only: new Set([i]), tap: 'post-fx' }));
    const r = await s.studio.renderBuffers([{ row: 1, bars: 1 }], 0, outs, undefined, { isolate: new Set([4, 5]) });
    const [a, b] = r.pcm;
    let peak = 0, maxError = 0;
    for (let i = 0; i < a.length; i++) {
      peak = Math.max(peak, Math.abs(a[i]));
      maxError = Math.max(maxError, Math.abs(a[i] - b[i]));
    }
    return { frames: r.frames, peak, maxError, skipped: r.skipped };
  });
  assert(signal.frames > 0 && signal.peak > 0.01 && signal.maxError <= 1e-6, JSON.stringify(signal));
  assert.deepEqual(signal.skipped, []);
  console.log('Matching stereo stems', signal);

  await page.evaluate(ids => {
    const s = window.__wubl;
    s.usePreset('COMPOSE');
    s.setLayout(l => ({ ...l, right: { open: true, view: 'params' }, bottom: { open: true, view: 'roll', max: false } }));
    ids.forEach((id, i) => {
      s.openWindow(id);
      s.moveWindow(id, { x: 190 + 431 * i, y: 294, scale: 1.28 });
    });
    s.launchScene(1);
  }, ids);
  await page.waitForFunction(() => window.__wubl.meters.peaks.slice(4, 6).every(p => p > 0.001));
  // The slot changes size without a window resize. A stale backing buffer can
  // otherwise leave a correct-looking but blurry surface in the larger slot.
  async function checkPixels(minWidth) {
    await page.waitForFunction(({ id, minWidth }) => {
      const c = document.querySelector('#frames [data-instance="' + id + '"] canvas');
      if (!c) return false;
      const r = c.getBoundingClientRect();
      // This guest scales proportionally to fit its 1280 × 480 raster limit.
      const scale = Math.min(devicePixelRatio, 1280 / r.width, 480 / r.height);
      return r.left > 0 && r.width >= minWidth &&
        Math.abs(c.width - r.width * scale) <= 2 && Math.abs(c.height - r.height * scale) <= 2;
    }, { id: wasm, minWidth });
    const pixels = await surface.locator('canvas').evaluate(c => [c.width, c.height]);
    console.log('Surface pixels', pixels);
  }
  await checkPixels(400);
  const box = await surface.boundingBox();
  assert(box && box.width >= 320 && box.height >= 120);
  const { data } = PNG.sync.read(await page.screenshot({ clip: box }));
  let bright = 0;
  for (let i = 1; i < data.length; i += 4) if (data[i] > 120) bright++;
  assert(bright > 100 && bright < data.length / 8, 'expected a painted response curve');
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.35, { steps: 10 });
  await page.mouse.up();
  await page.waitForFunction(() => {
    const p = window.__wubl.project.tracks[5].instrument.params;
    // The floating module is scaled. The drag still spans 25% of its logarithmic
    // cutoff range and 15% of its resonance range, within a few pixels.
    return Math.abs(Math.log(p.cutoff / 420) / Math.log(8000 / 40) - 0.25) < 0.02 &&
      Math.abs(p.reso - 0.85) < 0.02;
  });
  const params = await page.evaluate(() => window.__wubl.project.tracks.slice(4, 6).map(t => t.instrument.params));
  assert.deepEqual(params[0], {}, 'dragging the WASM surface changed the web module');
  console.log('Independent XY control', params[1]);

  if (shots) {
    await page.waitForFunction(() => {
      const s = window.__wubl;
      return !s.status && s.studio.incPerSec > 0 && s.saveState === 'saved';
    });
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: join(shots, 'wubl-acid.png') });
    await page.screenshot({ path: join(shots, 'wubl-surfaces.png'), clip: { x: 180, y: 284, width: 863, height: 212 } });
  }
  await page.evaluate(id => {
    const s = window.__wubl;
    s.closeWindow(id);
    s.setLayout(l => ({ ...l, bottom: { open: true, view: 'surface', max: false } }));
  }, wasm);
  await checkPixels(500);

  const wav = () => page.evaluate(async () => {
    const file = await window.__wubl.studio.exportWav([{ row: 1, bars: 1 }], 0, undefined, { only: new Set([5]) });
    const data = await file.arrayBuffer();
    if (file.type !== 'audio/wav' || !new Int16Array(data, 44).some(v => Math.abs(v) > 100)) throw new Error('Empty WASM stem');
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
  });
  const before = await wav();
  const project = await page.evaluate(() => {
    const s = window.__wubl;
    const snapshot = JSON.parse(JSON.stringify(s.project));
    s.clearTrack(5);
    return snapshot;
  });
  await surface.waitFor({ state: 'detached' });
  await page.evaluate(p => window.__wubl.replaceProject(p), project);
  await streaming(page, ids);
  assert.deepEqual(await wav(), before, 'restored WASM stem differs from the original');
  await check();
  console.log('WASM module remounted with identical WAV bytes');
});
