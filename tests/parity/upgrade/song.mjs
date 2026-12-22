import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { starter } from '../../../apps/desktop/test/session.mjs';
import { FUZZSAW } from '../../e2e/fixtures/modules.mjs';
import { checkArchivePrivacy } from './account.mjs';

const { unzipSync } = createRequire(new URL('../../../apps/studio/package.json', import.meta.url))('fflate');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Use the older SDK and encoder. An upgrade has to handle the module already on disk.
export async function makeFixture(reference) {
  const load = path => import(pathToFileURL(join(reference, path)).href);
  const { DEVICE_RUNTIME } = await load('apps/studio/src/generated/device-runtime.ts');
  const { wrapModule } = await load('apps/studio/src/module-source.ts');
  const { encodeWav } = await load('packages/engine/src/wav.ts');
  const html = wrapModule('FUZZSAW', FUZZSAW, DEVICE_RUNTIME);
  const pcm = Float32Array.from({ length: 24_000 }, (_, i) =>
    Math.sin(Math.floor(i / 2) * 2 * Math.PI * (i % 2 ? 440 : 330) / 48_000) * 0.3);
  const wav = Buffer.from(encodeWav(pcm, 48_000, 'f32')).toString('base64');
  return { html, wav, kind: 'sha256:' + sha(html), sample: 'sha256:' + sha(pcm) };
}

export async function seed(page, fixture) {
  await starter(page);
  const result = await page.evaluate(async ({ html, wav, source }) => {
    const s = window.__wubl;
    const module = await s.loadBytes(html, { title: 'FUZZSAW', source, track: 0 });
    if (!module.ok) throw Error(module.reason);
    const track = s.project.tracks.findIndex(t => !t.instrument && t.slots.every(c => !c));
    const input = Uint8Array.from(atob(wav), c => c.charCodeAt(0));
    const audio = await s.importSampleBytes(input.buffer, 'stereo.wav', { track, slot: 0 });
    if (!audio.ok) throw Error(audio.reason);
    const details = await s.describeSample(audio.sample, { license: 'cc0', tags: ['field'] });
    if (!details.ok) throw Error(details.reason);
    s.savePreset('STAGE');
    s.setAgentMode('suggest');
    s.setLock('tempo', true);
    return { kind: module.kind, sample: audio.sample, track };
  }, { html: fixture.html, wav: fixture.wav, source: FUZZSAW });
  assert.equal(result.kind, fixture.kind);
  assert.equal(result.sample, fixture.sample);
  return result;
}

export async function revise(page, version) {
  await page.evaluate(n => {
    const s = window.__wubl;
    s.setOctave(n === 1 ? 6 : 5);
    s.edit(p => ({ ...p, name: 'night train ' + n, bpm: 120 + n }));
  }, version);
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
  const label = 'take ' + version;
  await page.keyboard.press('Meta+o');
  await page.locator('.projects .actions').getByText('SAVE VERSION').click();
  await page.locator('.projects .vname').fill(label);
  await page.keyboard.press('Enter');
  await page.locator('.projects .ver').filter({ hasText: label }).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.projects').waitFor({ state: 'detached' });
}

export async function restore(page, number) {
  await page.keyboard.press('Meta+o');
  await page.locator('.projects [data-version="' + number + '"]').click();
  await page.locator('.projects .actions').getByText('RESTORE v' + number).click();
  await page.locator('.projects').waitFor({ state: 'detached' });
  await page.waitForFunction(n => {
    const s = window.__wubl;
    return s.project.name === 'night train ' + n && s.saveState === 'saved';
  }, number);
}

// Capture the studio's exact download before Chromium can open an OS save dialog.
async function download(page, conversations) {
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.__song = null;
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download) return click.call(this);
      HTMLAnchorElement.prototype.click = click;
      window.__song = { name: this.download, url: this.href };
    };
  });
  if (conversations) {
    await page.getByRole('button', { name: /^FILE/ }).click();
    await page.getByRole('menuitem', { name: /^Export/ }).click();
    await page.getByText('Song file with agent conversations').click();
  } else await page.keyboard.press('Meta+Shift+s');
  await page.waitForFunction(() => !!window.__song);
  const { name, base64 } = await page.evaluate(async () => {
    const { name, url } = window.__song;
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { name, base64: btoa(binary) };
  });
  assert.match(name, /\.wubl\.zip$/);
  return { name, buffer: Buffer.from(base64, 'base64'), mimeType: 'application/zip' };
}

export async function archive(page, { kind, sample }, conversations = false) {
  const file = await download(page, conversations);
  const entries = unzipSync(file.buffer);
  checkArchivePrivacy(entries);
  const html = 'modules/' + kind.slice(7) + '.html';
  const wav = 'samples/' + sample.slice(7) + '.wav';
  const names = ['project.json', 'modules.json', 'samples.json', html, wav];
  if (conversations) names.push('conversations.json');
  names.sort();
  assert.deepEqual(Object.keys(entries).sort(), names);
  assert.equal(sha(entries[html]), kind.slice(7));
  const read = path => JSON.parse(new TextDecoder().decode(entries[path]));
  const { title, at, source } = read('modules.json')[kind];
  assert.equal(source, FUZZSAW);
  assert.equal(title, 'FUZZSAW');
  assert.ok(Number.isSafeInteger(at));
  assert.equal(read('samples.json')[sample].about.license, 'cc0');
  assert.deepEqual(read('samples.json')[sample].about.tags, ['field']);
  // Compare every decoded member. ZIP container timestamps depend on when Save was pressed.
  const members = Object.fromEntries(names.map(name => [name, sha(entries[name])]));
  // The old importer reconstructs { title, source, at }. LOAD wrote { title, at, source }.
  // Require the precise original serialization on each path, including every property.
  const moduleHash = data => sha(JSON.stringify({ [kind]: data }, null, 1));
  const loaded = moduleHash({ title, at, source });
  const imported = moduleHash({ title, source, at });
  const chats = conversations ? read('conversations.json') : undefined;
  return { file, members, loaded, imported, chats };
}

export async function openArchive(page, { file, profile }) {
  const old = await page.evaluate(() => localStorage.getItem('wubl.openProject'));
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles(file);
  // startProject records the new id before awaiting library.load and replacing the open song.
  await page.waitForFunction(([id, title]) => {
    const current = localStorage.getItem('wubl.openProject');
    const s = window.__wubl;
    return current && current !== id && s.project.name === title && s.saveState === 'saved';
  }, [old, profile.title]);
}
