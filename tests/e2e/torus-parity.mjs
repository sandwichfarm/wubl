// Optional reference comparison. Pass a local checkout of music-torus-instrument.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const source = process.argv[2];
if (!source) throw new Error('Usage: node tests/e2e/torus-parity.mjs <path-to-music-torus-instrument>');
const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 740 } });
  await page.context().setOffline(true);
  for (const [globalName, file] of [
    ['reference', resolve(source, 'audio.ts')],
    ['voices', resolve(source, 'types.ts')],
    ['instrument', fileURLToPath(new URL('../../devices/torus/src/instrument/audio.ts', import.meta.url))],
  ]) {
    const result = await build({ entryPoints: [file], format: 'iife', globalName, bundle: true, write: false });
    await page.addScriptTag({ content: result.outputFiles[0].text });
  }
  const metrics = await page.evaluate(async () => {
    // Replace the context only. Render the complete graph, including both
    // dynamics stages, at the same time and sample rate on both sides.
    async function render(Engine, voice, mode) {
      const ctx = new OfflineAudioContext(2, 16384, 48000);
      const engine = new Engine((output) => output.connect(ctx.destination));
      engine.openContext = () => ctx;
      engine.setSpatialMode(mode);
      engine.setA4Hz(444);
      engine.setEq({ lowGain: 3.5, highGain: 2, midQ: 1.75, midFreq: 700, midGain: -4 });
      void engine.unlock();
      engine.setLevels([0.86]);
      engine.setListenerDistance(7.5, 12);
      engine.sync([[50, 53, 57]], [{ x: 1.8, y: 0.75, z: -1.6 }], [voice]);
      return ctx.startRendering();
    }
    let samples = 0, maxError = 0, minPeak = 1;
    for (const mode of reference.SPATIAL_MODES) {
      for (const voice of voices.INSTRUMENTS) {
        const a = await render(reference.SpatialEngine, voice, mode);
        const b = await render(instrument.SpatialEngine, voice, mode);
        for (const ch of [0, 1]) {
          const x = a.getChannelData(ch), y = b.getChannelData(ch);
          let peak = 0;
          for (let i = 0; i < x.length; i++) {
            samples++;
            maxError = Math.max(maxError, Math.abs(x[i] - y[i]));
            peak = Math.max(peak, Math.abs(x[i]));
          }
          minPeak = Math.min(minPeak, peak);
        }
      }
    }
    return { samples, maxError, minPeak };
  });
  console.log(metrics);
  assert.equal(metrics.samples, 15 * 3 * 2 * 16384);
  assert.ok(metrics.minPeak > 0);
  assert.ok(metrics.maxError < 1e-5);
} finally {
  await browser.close();
}
