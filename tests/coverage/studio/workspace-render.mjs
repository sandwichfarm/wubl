import assert from 'node:assert/strict';
import { DEVICE_RUNTIME } from '../../../apps/studio/src/generated/device-runtime.ts';
import { wrapModule } from '../../../apps/studio/src/module-source.ts';
import { SOFTLP } from '../../e2e/fixtures/modules.mjs';
import { context, download, fileMenu, find, ready, shortcut } from './workspace-commands.mjs';

async function oneBar(page) {
  await fileMenu(page, 'Empty song', 'New from');
  await ready(page, 'untitled');
  await shortcut(page, 'Shift+Digit1');
  await find(page, 'Export selected scene');
  assert.equal(await page.evaluate(() => window.__wubl.status), 'nothing to export: the song has no clips');
  assert.equal(await page.locator('[data-export-stage]').count(), 0);

  // Exactly one second per bar. The direct audio exports append two seconds of tail.
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setBpm(240);
    s.addModuleAt('poly', { track: 0, slot: 0 });
    s.select({ track: 0, scene: 0 });
    s.createClip(0, 0, 1);
    s.setNotes(() => [{ tick: 0, dur: 960, pitch: 60, vel: 0.8 }]);
  });
  await ready(page, 'untitled');
}

async function localEffect(page) {
  const html = wrapModule('SOFTLP', SOFTLP, DEVICE_RUNTIME);
  const loaded = await page.evaluate(source => window.__wubl.loadBytes(source, { place: false }), html);
  assert.ok(loaded.ok, loaded.reason);
  const chain = () => page.evaluate(() => window.__wubl.selectedTrack.effects.map(d => d.kind));
  assert.deepEqual(await chain(), []);
  await find(page, 'Add SOFTLP (effect)');
  await page.waitForFunction(kind => window.__wubl.devices.some(d => d.kind === kind && d.status === 'streaming'), loaded.kind);
  assert.deepEqual(await chain(), [loaded.kind]);
}

async function mix(page, start, { bars, filename }) {
  const { bytes, name } = await download(page, start);
  assert.equal(name, filename);
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
  const rate = bytes.readUInt32LE(24);
  const frame = bytes.readUInt16LE(32);
  assert.deepEqual([rate, frame], [48000, 4]);
  const second = rate * frame;
  assert.equal(bytes.length, 44 + (bars + 2) * second);
  for (let bar = 0; bar < bars; bar++) {
    const attack = 44 + bar * second;
    const pcm = new Int16Array(bytes.buffer, bytes.byteOffset + attack, rate / 2);
    assert.ok(pcm.some(x => Math.abs(x) > 1024), 'each bar must have an audible attack');
  }
  await page.locator('[data-export-stage="done"] [data-export-close]').click();
  assert.equal(await page.locator('[data-export-stage]').count(), 0);
}

async function freeze(page) {
  const header = page.locator('[data-drop-track="0"]');
  const read = () => page.evaluate(() => window.__wubl.project.tracks[0]);
  const before = await read();
  await context(page, header, 'Freeze');
  await header.locator('[data-frozen="0"]').waitFor();
  const frozen = await read();
  assert.ok(frozen.frozen.sample);
  assert.ok(frozen.frozen.frames >= 48000);
  assert.equal(frozen.instrument.id, before.instrument.id);
  await context(page, header, 'Unfreeze');
  await page.waitForFunction(() => window.__wubl.info(window.__wubl.selectedDevice)?.status === 'streaming');
  assert.deepEqual(await read(), before);
}

export async function workspaceRender(page) {
  await oneBar(page);
  await localEffect(page);
  await mix(page, () => find(page, 'Export song as WAV'), { bars: 2, filename: 'untitled.wav' });
  await find(page, 'Place selected clip at the position');
  for (const [command, bars, filename] of [
    ['Song as WAV (timeline)', 1, 'untitled.wav'],
    ['Scene sequence', 2, 'untitled.wav'],
    ['Selected scene', 4, 'untitled-1.wav'],
  ]) {
    await mix(page, () => fileMenu(page, command, 'Export'), { bars, filename });
  }
  await freeze(page);
}
