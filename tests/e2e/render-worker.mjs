// node tests/e2e/render-worker.mjs after building the studio. WUBL_SHOTS=1 captures the pending jobs.
// Only delivery of the reply is delayed. Both the worker and the fallback use the production render path.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { previewOrigin, startPreview } from '../../apps/studio/test/preview.mjs';
import { checkStatus, control, play } from './render/controls.mjs';

function observeWorker(unavailable) {
  if (window !== top) return;
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: undefined });
  Object.defineProperty(document, 'modelContext', {
    value: { registerTool(tool) { if (tool.name === 'wubl_render_preview') window.preview = tool.execute; } },
  });
  localStorage.setItem('wubl.webmcp', '1');
  const log = window.work = { attempts: 0, stopped: 0, jobs: [], held: [], hold: false, release: null };
  window.Worker = class extends Worker {
    constructor(url, options) {
      const render = String(url).includes('render.worker');
      if (render) {
        log.attempts++;
        if (unavailable) throw new DOMException('Worker unavailable', 'SecurityError');
      }
      super(url, options);
      this.render = render;
      if (!render) return;
      this.addEventListener('message', (event) => {
        // Let startup traffic through, including the engine request and its reply port.
        const kind = event.data?.kind;
        if (!log.hold || (kind !== 'analyse' && kind !== 'encode')) return;
        log.held.push(kind);
        event.stopImmediatePropagation();
        log.release = () => {
          log.hold = false;
          log.release = null;
          this.dispatchEvent(new MessageEvent('message', { data: event.data }));
        };
      }, true);
    }
    postMessage(data, transfer) {
      if (!this.render) return super.postMessage(data, transfer);
      const pcm = data.kind === 'encode' ? [data.pcm] : [data.input.master, ...data.input.stems.map((s) => s.pcm)];
      const bytes = pcm.map((p) => p.byteLength);
      super.postMessage(data, transfer);
      log.jobs.push({ kind: data.kind, bytes, transferred: pcm.every((p) => !p.buffer.byteLength) });
    }
    terminate() {
      if (this.render) {
        log.stopped++;
        log.release = null;
        log.hold = false;
      }
      super.terminate();
    }
  };
}

async function start(page, unavailable) {
  await page.addInitScript(observeWorker, unavailable);
  await page.route('**/*', (route) => new URL(route.request().url()).origin === previewOrigin ? route.continue() : route.abort());
  await page.routeWebSocket('**/*', (socket) => socket.close());
  await page.goto(previewOrigin + '/?starter');
  await page.mouse.click(720, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'));
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const s = window.__wubl;
    s.placeScene(0, 0);
    s.setLayout((l) => ({ ...l, right: { open: true, view: 'ears' } }));
  });
  await page.locator('[data-ears-render]').waitFor();
}

const hold = (page) => page.evaluate(() => { window.work.hold = true; });
const pending = (page) => page.waitForFunction(() => !!window.work.release);
const release = (page) => page.evaluate(() => window.work.release());
const jobs = (page) => page.evaluate(() => window.work.jobs.map((j) => j.kind));

async function capture(page, name) {
  if (process.env.WUBL_SHOTS !== '1') return;
  await page.waitForFunction(() => !window.__wubl.status);
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  const path = join(process.env.WUBL_SHOT_DIR ?? 'docs/screenshots', `worker-${name}-1440x900.png`);
  await page.screenshot({ path, animations: 'disabled' });
}

async function playAndEdit(page) {
  await checkStatus(page, false, false);
  await control(page.locator(play), false);
  await page.locator(play).click();
  await page.waitForFunction(() => window.__wubl.playing);
  const frame = await page.evaluate(() => window.__wubl.studio.audibleFrame);
  await page.locator('[aria-label="Mute KIT"]').click();
  assert.ok(await page.evaluate(() => window.__wubl.project.tracks[0].mute));
  await page.locator('[aria-label=Undo]').click();
  assert.equal(await page.evaluate(() => window.__wubl.project.tracks[0].mute), false);
  await page.waitForFunction((start) => window.__wubl.playing && window.__wubl.studio.audibleFrame > start + 32000, frame);
  assert.ok(await page.evaluate(() => !!window.work.release), 'work is still pending');
}

async function beginExport(page, stems = false) {
  await page.locator('[data-export-open]').click();
  if (stems) await page.getByRole('button', { name: 'MIX + STEMS', exact: true }).click();
  await page.locator('[data-export-go]').click();
}

async function cancelQueuedPreview(page) {
  await page.locator('[data-export-hide]').click();
  await page.evaluate(() => {
    window.controller = new AbortController();
    const request = { range: { bars: [1, 4] }, stems: true, fresh: true };
    window.preview(request, { signal: window.controller.signal }).then((s) => { window.answer = JSON.parse(s); });
  });
  await page.waitForFunction(() => window.__wubl.liveRender);
  await page.waitForFunction(() => !window.__wubl.liveRender);
  await page.evaluate(() => window.controller.abort());
  await page.waitForFunction(() => !!window.answer);
  assert.match(await page.evaluate(() => window.answer.error), /cancelled/i);
  assert.ok(await page.evaluate(() => !!window.work.release), 'aborting the preview left the encoder alone');
  await page.locator('[data-export-chip=encoding]').click();
  console.log('PASS  abort WebMCP preview queued behind WAV encoding');
}

async function cancelStems(page, active = false) {
  await beginExport(page, true);
  await page.locator('[data-export-stage=encoding]').waitFor();
  if (active) {
    await pending(page);
    await cancelQueuedPreview(page);
  }
  await page.locator('[data-export-cancel]').click();
  await page.locator('[data-export-stage=options]').waitFor();
  await page.keyboard.press('Escape');
}

async function analyse(page, unavailable) {
  if (!unavailable) await hold(page);
  await page.locator('[data-ears-render]').click();
  if (!unavailable) {
    await pending(page);
    await page.locator('[data-ears-cancel]').waitFor();
    await playAndEdit(page);
    // Keep an unrelated analysis in flight while an export joins the queue and is cancelled.
    await cancelStems(page);
    assert.deepEqual(await jobs(page), ['analyse'], 'the encoder was queued behind analysis');
    assert.equal(await page.evaluate(() => window.work.stopped), 0);
    await release(page);
  }
  await page.locator('[data-ears-stereo]').waitFor();
  const summary = await page.evaluate(() => {
    const { id, renderMs, ...measurements } = window.__wubl.ears;
    return measurements;
  });
  assert.ok(Number.isFinite(summary.loudness.integrated_lufs) && summary.stems.length >= 4);
  if (!unavailable) {
    await capture(page, 'measurements');
    assert.deepEqual(await jobs(page), ['analyse'], 'no queued WAV jobs after cancellation');
    console.log('PASS  playback and edits during analysis, queued stems cancelled');
  }
  return summary;
}

async function cancelActive(page) {
  const prior = await page.evaluate(() => {
    const s = window.__wubl;
    s.setBpm(s.project.bpm + 1);
    return s.ears.id;
  });
  await hold(page);
  await page.locator('[data-ears-render]').click();
  await pending(page);
  await playAndEdit(page);
  const switchPane = view => page.evaluate(view => window.__wubl.setLayout(l => ({ ...l, right: { open: true, view } })), view);
  await switchPane('params');
  await page.locator('[data-ears]').waitFor({ state: 'detached' });
  await switchPane('ears');
  await page.locator('[data-ears-cancel]').waitFor();
  await capture(page, 'analysis-playing');
  await page.locator('[data-ears-cancel]').click();
  await page.locator('[data-ears-render]').waitFor();
  assert.equal(await page.evaluate(() => window.__wubl.ears.id), prior, 'cancel leaves last analysis intact');
  assert.equal(await page.evaluate(() => window.work.stopped), 1);
  await page.locator('[aria-label=Undo]').click();
  await page.locator('[data-ears-render]').click();
  await page.waitForFunction((id) => window.__wubl.ears.id !== id && window.__wubl.ears.renderMs === 0, prior);
  assert.deepEqual(await jobs(page), ['analyse', 'analyse'], 'no new worker job on a cache hit');
  await hold(page);
  await cancelStems(page, true);
  assert.equal(await page.evaluate(() => window.work.stopped), 2);
  assert.deepEqual(await jobs(page), ['analyse', 'analyse', 'encode']);
  console.log('PASS  cancel active analysis and encoding without saving');
}

async function wav(page, unavailable) {
  if (!unavailable) await hold(page);
  await beginExport(page);
  if (!unavailable) {
    await pending(page);
    await page.locator('[data-export-stage=encoding]').waitFor();
    await page.locator('[data-export-hide]').click();
    await playAndEdit(page);
    const chip = page.locator('[data-export-chip=encoding]');
    assert.match(await chip.innerText(), /ENCODING/);
    await capture(page, 'encoding-playing');
    await chip.click();
    assert.match(await page.locator('[data-export-stage=encoding]').innerText(), /you can play and edit/i);
    await capture(page, 'encoding');
  }
  const download = page.waitForEvent('download');
  if (!unavailable) await release(page);
  const bytes = await readFile(await (await download).path());
  await page.locator('[data-export-stage=done]').waitFor();
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.readUInt16LE(34), 16);
  return bytes;
}

async function run(browser, unavailable) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [], downloads = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  try {
    await start(page, unavailable);
    const summary = await analyse(page, unavailable);
    if (!unavailable) await cancelActive(page);
    const bytes = await wav(page, unavailable);
    assert.equal(downloads.length, 1, 'only the successful export downloaded');
    const log = await page.evaluate(() => window.work);
    assert.ok(log.attempts > 0);
    const sent = await jobs(page);
    assert.deepEqual(sent, unavailable ? [] : ['analyse', 'analyse', 'encode', 'encode']);
    assert.deepEqual(log.held, sent, 'paused the actual reply to every render job');
    if (!unavailable) {
      assert.equal(log.jobs[0].bytes.length, summary.stems.length + 1);
      assert.ok(log.jobs.every((j) => j.transferred && j.bytes.every((n) => n > 0)), 'PCM transferred');
      console.log('PASS  playback and edits while encoding, transfer of master, stems and export PCM');
    }
    assert.deepEqual(errors, []);
    return { summary, bytes };
  } finally {
    await page.close();
  }
}

const server = await startPreview();
let browser;
try {
  browser = await chromium.launch({ headless: true, args: [
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--password-store=basic', '--use-mock-keychain',
  ] });
  const worker = await run(browser, false);
  const fallback = await run(browser, true);
  assert.deepEqual(worker.summary, fallback.summary, 'analysis values');
  assert.ok(worker.bytes.equals(fallback.bytes), 'same dithered WAV bytes');
  console.log(`PASS  unavailable worker gives identical analysis and all ${worker.bytes.length} WAV bytes`);
} finally {
  await browser?.close();
  await server.close();
}
