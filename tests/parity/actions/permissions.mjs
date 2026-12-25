import assert from 'node:assert/strict';
import { checkArchivePrivacy } from '../upgrade/account.mjs';

const limits = "Change the agent's own limits, connections, keys or the sound policy";

// Keep exported JSON in the disposable profile. Read the actual blob and name
// before the browser or desktop host can display a file picker.
export async function downloadJson(page, trigger) {
  await page.evaluate(() => {
    window.replayClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download || !this.href.startsWith('blob:')) throw Error('Unexpected non-blob download');
      const name = this.download;
      window.replayFile = fetch(this.href).then(async response => ({ name, data: await response.text() }));
    };
  });
  try {
    await trigger();
    await page.waitForFunction(() => !!window.replayFile);
    const { name, data } = await page.evaluate(() => window.replayFile);
    checkArchivePrivacy([Buffer.from(data)]);
    assert.match(name, /\.json$/);
    return { name, body: JSON.parse(data) };
  } finally {
    await page.evaluate(() => {
      HTMLAnchorElement.prototype.click = window.replayClick;
      delete window.replayClick;
      delete window.replayFile;
    });
  }
}

async function share(trace) {
  const { page } = trace;
  await page.evaluate(() => {
    const clipboard = { async writeText(text) { window.replayClipboard = text; } };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
  });
  try {
    await trace.human('Share a project', () => trace.find('Copy song to clipboard'), 'Copy the whole song to a temporary clipboard');
    assert.ok(await page.evaluate(() => window.replayClipboard === JSON.stringify(window.__wubl.project)));
  } finally {
    await page.evaluate(() => { delete navigator.clipboard; delete window.replayClipboard; });
  }
}

async function persist(trace) {
  const { page } = trace;
  await page.evaluate(() => {
    window.storageAsks = 0;
    navigator.storage.persisted = async () => window.storageAsks === 2;
    navigator.storage.persist = async () => ++window.storageAsks === 2;
  });
  const dialog = page.getByRole('dialog', { name: 'Projects' });
  const persist = dialog.getByRole('button', { name: 'PERSIST' });
  try {
    await trace.press('ControlOrMeta+o');
    const action = 'Ask the browser to keep the storage';
    await trace.human(action, async () => {
      await persist.click();
      await page.waitForFunction(() => window.__wubl.status.includes('browser said no'));
      assert.equal(await page.evaluate(() => window.storageAsks), 1);
    }, 'Storage persistence denied');
    await trace.human(action, async () => {
      await persist.click();
      await dialog.getByText('the browser keeps this storage').waitFor();
      assert.equal(await page.evaluate(() => window.storageAsks), 2);
    }, 'Storage persistence granted');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  } finally {
    await page.evaluate(() => {
      delete navigator.storage.persisted;
      delete navigator.storage.persist;
      delete window.storageAsks;
    });
  }
}

async function fileSettings(trace) {
  const action = 'Export or import settings';
  const page = trace.page;
  const before = (await trace.capture()).controls;
  const valid = { 'keys.octave': before.octave === 6 ? 4 : 6, 'keys.velocity': 0.43 };
  const values = { ...valid, 'unknown.fixture': true, 'audio.horizon': -1 };
  await page.locator('[data-settings-open]').click();
  const dialog = page.locator('[data-settings]');
  const state = await trace.human(action, async () => {
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ wubl_settings: 1, values })),
    });
    await page.waitForFunction(() => window.__wubl.status.includes('2 changed, 2 skipped (unknown.fixture, audio.horizon)'));
  }, 'Import valid settings alongside unknown and invalid values');
  assert.equal(state.controls.horizon, before.horizon);
  assert.equal(state.controls.octave, valid['keys.octave']);
  assert.equal(state.controls.velocity, valid['keys.velocity']);
  await trace.human(action, async () => {
    const trigger = () => dialog.getByRole('button', { name: 'EXPORT…' }).click();
    const { name, body } = await downloadJson(page, trigger);
    assert.equal(name, 'wubl-settings.json');
    assert.equal(body.wubl_settings, 1);
    assert.ok(!Object.hasOwn(body.values, 'unknown.fixture'));
    assert.equal(body.values['audio.horizon'], before.horizon);
    for (const [id, value] of Object.entries(valid)) assert.equal(body.values[id], value);
  }, 'Read the exported JSON and verify changed and retained settings');
  await dialog.getByRole('button', { name: 'Close settings' }).click();
  await dialog.waitFor({ state: 'detached' });
  for (const [id, value] of Object.entries(valid)) assert.equal((await trace.run('settings.get', { id })).value, value);
}

async function soundPolicy(trace) {
  const approval = 'Approve a paid commission (musician only)';
  const toggle = on => trace.setting('sound.auto_approve', async row => {
    const button = row.locator('[data-value="' + on + '"]');
    assert.equal(await button.getAttribute('aria-pressed'), 'false');
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
  });
  await trace.human([limits, approval], () => toggle(true), 'Enable Auto approve in a profile with no sound requests');
  await trace.refuse('settings.get', { id: 'sound.auto_approve' }, /no setting/, 'Current approval policy stays private', limits);
  await trace.human(limits, () => toggle(false), 'Disable Auto approve');
  for (const [id, value] of [['agent.budget', 'auto'], ['agent.team_mode', 'own'], ['agent.team_max', 2]]) {
    await trace.refuse('settings.set', { id, value }, /musician's to set/, 'Cannot change agent limits', limits);
  }
}

export async function permissions(trace) {
  await share(trace);
  await persist(trace);
  await soundPolicy(trace);
  await fileSettings(trace);
}
