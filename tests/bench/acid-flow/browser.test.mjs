import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { layoutProof } from '../standalone/chains.mjs';
import { freshProfile, withStudio } from './browser.mjs';
import { config, events } from './fixture.mjs';
import { exportScene, liveWindow, scene } from './scene.mjs';
import { inspect, workbench } from './workbench.mjs';

// A static fake Studio exercises page serialization, fresh profiles, counter selection and
// failure reporting. Its mixer only emits synthetic snapshots. No Acid binaries or benchmarks run.
async function installFixture() {
  const sources = { iframe: '<html>test</html>', wasm: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]) };
  const pins = {};
  for (const [projection, src] of Object.entries(sources)) {
    const bytes = typeof src === 'string' ? new TextEncoder().encode(src) : src;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
    pins[projection] = { projection, protocol: 'flow', hash };
  }
  const ctx = new AudioContext({ sampleRate: 48000 });
  await ctx.setSinkId('');
  await ctx.resume();
  const track = i => ({ id: 'track-' + i, instrument: null, slots: [null], effects: [] });
  const port = new EventTarget();
  const studio = { ctx, devices: new Map(), audio: { driver: 'AudioWorklet', node: { port } },
    quiet: { depth: 0, until: 135000 }, healthLog: [], leadFrames: 2432, audibleFrame: 0,
    routingDiagnostics: { lostBlocks: 0, skippedBlocks: 0, sinkErrors: 0, sinkWorkerFailures: 0 },
    deviceInfo(id) { return this.devices.get(id); },
    health() { return Array.from(this.devices.keys(), id => ({ id, blocks: Math.floor(this.audibleFrame / 512) })); },
    benchDriver(src) {
      return {
        hello: { encodings: ['f32'] },
        reset() { studio.resets++; },
        render(t, frames) {
          const value = src.projection === 'wasm' && studio.different ? 0.1 : 0.25;
          return { pcm: new Float32Array(frames * 2).fill(value) };
        },
        close() { studio.closed++; },
      };
    },
    closed: 0, resets: 0, renders: 0,
    renderBuffers() {
      const n = this.renders++;
      const sample = this.corrupt && n % 2 ? 0.5 : 0.25;
      return { frames: 192000, skipped: [], pcm: [new Float32Array(384000).fill(sample)] };
    },
  };
  window.__wubl = {
    studio, audioRunning: true, devices: Array(7).fill({ status: 'streaming' }),
    arrangement: { lanes: [] }, project: { tracks: Array.from({ length: 7 }, (_, i) => track(i)) },
    usePreset(name) { this.preset = name; },
    replaceProject(p) { this.project = p; this.devices = []; },
    edit(fn) { this.project = fn(this.project); },
    addTrack() { return this.project.tracks.push(track(this.project.tracks.length)); },
    builtinPin(kind, projection) { return kind === 'acid' ? pins[projection] : undefined; },
    moduleBytes(kind, pin) {
      const src = sources[pin.projection];
      return { ...pin, ...(typeof src === 'string' ? { html: src } : { wasm: src }) };
    },
    addDevice(kind, i, projection) {
      const id = 'acid-' + i, pin = this.builtinPin(kind, projection);
      this.project.tracks[i].instrument = { id, kind, pin };
      this.devices.push({ id });
      this.studio.devices.set(id, { status: 'streaming', handle: pin, encoding: 'f32' });
    },
    createClip(i, slot) { this.project.tracks[i].slots[slot] = { notes: [] }; },
    setClipNotes(i, slot, fn) { this.project.tracks[i].slots[slot].notes = fn(); },
    launchScene() {
      this.playing = true;
      queueMicrotask(() => this.tick(port));
    },
    tick(port) {
      const fill = v => Array(this.devices.length).fill(v);
      for (const frame of [48000, 96000, 144000, 240000, 336000]) {
        studio.audibleFrame = frame;
        const starved = fill(frame < 144000 ? 0 : frame === 336000 ? 3 : 2);
        port.dispatchEvent(new MessageEvent('message', { data: { t: 'meters', frame, peaks: fill(0.1), starved } }));
      }
    },
  };
}

async function browserFixture(t, run) {
  const workDir = mkdtempSync(join(tmpdir(), 'acid-browser-'));
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  const dist = join(workDir, 'dist');
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), '<link rel="icon" href="data:,"><script type="module" src="/app.js"></script>');
  writeFileSync(join(dist, 'app.js'), '(' + installFixture.toString() + ')()');
  return withStudio({ dist, workDir, signal: AbortSignal.timeout(60000) }, run);
}

test('browser probes use a fresh, muted profile and compare both pins before timing', async t => {
  await browserFixture(t, async session => {
    await freshProfile(session, async (page, build) => {
      assert.equal(build, '/app.js');
      await page.evaluate(() => { localStorage.setItem('test', 'set'); });
      const sources = await inspect(page);
      const pins = [sources.acid.pin, sources['acid-wasm'].pin];
      const input = { pins, events: events.slice(0, 3), config: { ...config, warm: 2, blocks: 3 }, compare: true };
      const parity = await page.evaluate(workbench, input);
      assert.match(parity.pcmSha256, /^[0-9a-f]{64}$/);
      assert.deepEqual(parity, { samples: 3072, peak: 0.25, maxError: 0, different: 0, rmsError: 0, pcmSha256: parity.pcmSha256 });
      await page.evaluate(() => { window.__wubl.studio.different = true; });
      assert.equal((await page.evaluate(workbench, input)).different, 3072);
      const measured = await page.evaluate(workbench, { ...input, compare: false });
      assert.equal(measured.rounds.length, 3);
      assert.deepEqual(await page.evaluate(() => {
        const { closed, resets } = window.__wubl.studio;
        return [closed, resets];
      }), [6, 12]);
    });
    await freshProfile(session, async page => {
      assert.equal(await page.evaluate(() => localStorage.getItem('test')), null);
    });
  });
});

test('the scene reads complete, unsuppressed meter intervals and verifies the second render', async t => {
  await browserFixture(t, session => freshProfile(session, async page => {
    const row = { arm: 'E', projection: 'wasm', count: 8 };
    await scene(page, row, layoutProof);
    assert.equal(row.stage, 'check');
    assert.equal(row.liveFrames, 192000);
    assert.equal(row.liveXruns, 8);
    assert.equal(row.minBlocks, 375);
    assert.equal(row.masked, false);
    assert.equal(row.exportPeak, 0.25);
    assert.equal(row.placements.length, 8);
    assert.equal(row.placements[0].mounted.projection, 'wasm');
    assert.notEqual(row.layoutHash, row.semanticLayoutHash);
    const mix = await page.evaluate(() => {
      const s = window.__wubl, t = s.project.tracks.at(-1);
      return [s.preset, t.volume, t.slots[0].notes[0].pitch, s.studio.renders];
    });
    assert.deepEqual(mix, ['MIX', -30, 43, 2]);
    await page.evaluate(() => { window.__wubl.studio.corrupt = true; });
    await assert.rejects(page.evaluate(exportScene, config), /non-repeatable/);
    await assert.rejects(page.evaluate(liveWindow, { count: 7, config }), /Unexpected Studio/);
  }));
});
