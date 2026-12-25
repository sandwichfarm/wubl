import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PARITY } from '../../../apps/studio/src/agent/parity.ts';
import { FLOW_INSTRUMENT } from '../../../apps/studio/src/agent/flow-instrument.ts';
import { moduleBuilder } from '../instrument.mjs';

// A historical editable instrument with the same control surface as the HTML example.
const script = `wubl.runDevice({
  name: 'SIMPLE', role: 'instrument',
  params: [{ id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.3 }],
  pages: [{ name: 'MAIN', params: ['level'] }],
  create() {
    let v = 0, level = 0.3;
    return {
      noteOn() { v = 1; }, noteOff() { v = 0; }, panic() { v = 0; },
      param(id, value) { level = value; },
      render(pcm, start, count, ctx) {
        for (let i = start; i < start + count; i++) {
          pcm[i * 2] = pcm[i * 2 + 1] = v * level * Math.sin((i + ctx.frame) / 17);
        }
      }
    };
  }
});`;

async function prepare(page, root) {
  const build = await moduleBuilder(root);
  const old = await page.evaluate(async ({ html, script }) => {
    const s = window.__wubl;
    const result = await s.loadBytes(html, { source: script, sourceFormat: 'javascript', protocol: 'napplet', track: 0 });
    if (!result.ok) throw Error(result.reason);
    s.pick(0);
    s.deviceSlot = 0;
    s.setLayout(l => ({ ...l, right: { open: true, view: 'bench' } }));
    return s.project.tracks[0].instrument;
  }, { html: build('SIMPLE', script), script });
  await page.waitForFunction(id => window.__wubl.studio.deviceInfo(id)?.status === 'streaming', old.id);
  await page.locator('[data-bench-source]').click();
  assert.equal(await page.locator('[data-bench-code]').inputValue(), script);
  await page.locator('[data-bench-port]').click();
  await page.locator('[data-bench-code]').fill(FLOW_INSTRUMENT);
  return old;
}

async function hear(page, action) {
  const button = page.locator('[data-bench-' + action + ']');
  await button.click();
  await page.waitForFunction(selector => !document.querySelector(selector)?.disabled, '[data-bench-' + action + ']');
  assert.deepEqual(await page.locator('[data-bench] [role=alert]').allTextContents(), []);
}

async function approve(page, action, original, fork) {
  const prompt = page.waitForEvent('dialog');
  const click = page.locator('[data-bench-' + action + ']').click();
  const dialog = await prompt;
  const text = dialog.message();
  assert(text.includes('Original · ' + original) && text.includes('Fork · ' + fork));
  assert.match(text, action === 'fork' ? /^Save a separate local FLOW fork/ : /^Switch /);
  await dialog.accept();
  await click;
}

// Additional Web-only steps follow the entire frozen trace and have no pre-port counterpart.
export async function flowDraft(page, root) {
  const old = await prepare(page, root);
  const hash = createHash('sha256').update(FLOW_INSTRUMENT).digest('hex');
  await hear(page, 'audition');
  await hear(page, 'ab');
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-bench-download]').click()]);
  assert.equal(await readFile(await file.path(), 'utf8'), FLOW_INSTRUMENT);
  await approve(page, 'fork', old.pin.hash, hash);
  await page.locator('[data-bench-adopt]').waitFor();
  const slot = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__wubl.project.tracks[0].instrument)));
  assert.deepEqual(await slot(), old);
  await approve(page, 'adopt', old.pin.hash, hash);
  await page.waitForFunction(value => window.__wubl.project.tracks[0].instrument.kind === value, 'flow:' + hash);
  const changed = await slot();
  assert.equal(changed.id, old.id);
  assert.deepEqual(changed.params, old.params);
  assert.deepEqual(changed.pin, { protocol: 'flow', projection: 'iframe', hash });
  return [
    'Audition a FLOW draft before adding it', 'Compare the original and a FLOW draft', 'Save a FLOW document',
    'Make a separate FLOW fork', 'Switch one slot to a FLOW fork',
  ].map(label => {
    const index = PARITY.findIndex(row => row.action === label);
    assert(index >= 0);
    return { kind: 'musician', rows: [index + 1], label };
  });
}
