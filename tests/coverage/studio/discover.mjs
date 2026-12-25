import assert from 'node:assert/strict';
import { browse, browserLibrary } from './discover-browser.mjs';
import { review, cancelSeek, publishWithoutProject } from './discover-release.mjs';
import { npub, rejectSocialCall } from './discover-network.mjs';
export { configure } from './discover-network.mjs';

const row = (dialog, name) => dialog.locator('[data-nostr-discover-row]').filter({ hasText: name });
const note = (dialog, hasText) => dialog.locator('[data-nostr-discover-note]').filter({ hasText }).waitFor();

async function filters(dialog) {
  await row(dialog, 'Outside').waitFor();
  await dialog.locator('[data-nostr-discover-source="following"]').click();
  await dialog.locator('[data-nostr-discover-needs-account]').getByRole('button', { name: 'SHOW GLOBAL' }).click();
  await row(dialog, 'Outside').waitFor();
  await dialog.press('Space');
  assert.equal(await dialog.evaluate(() => window.__wubl.playing), false);
  await dialog.press('/');
  assert.equal(await dialog.locator('[data-nostr-discover-search]:focus').count(), 1);
  const search = dialog.locator('[data-nostr-discover-search]');
  await search.fill('x'.repeat(513));
  await dialog.locator('[data-nostr-discover-error]').filter({ hasText: /Invalid search/i }).waitFor();
  await search.fill('');
  await row(dialog, 'Outside').waitFor();
  await dialog.locator('[data-nostr-discover-facet-add="role"]').click();
  const input = dialog.locator('[data-nostr-discover-facet-input]');
  await input.fill(' Instrument ');
  await input.press('Enter');
  const results = dialog.getByRole('list', { name: 'Results' });
  await dialog.locator('[data-nostr-discover-facet="role:instrument"]').waitFor();
  await dialog.locator('[data-nostr-discover-progress][data-done="true"]').waitFor();
  const kinds = await results.locator('[data-nostr-discover-row]').evaluateAll(rows => rows.map(r => r.dataset.kind));
  assert.deepEqual(kinds.sort(), ['modules', 'presets', 'presets']);
  await dialog.locator('[data-nostr-discover-facet-add="role"]').click();
  await input.fill('instrument');
  await input.blur();
  assert.equal(await dialog.locator('[data-nostr-discover-facet]').count(), 1);
  await dialog.locator('[data-nostr-discover-facet]').click();
  await row(dialog, 'Outside').waitFor();
}

async function instrument(page, dialog) {
  const synth = row(dialog, 'FUZZSAW');
  await synth.click();
  await synth.press('ArrowDown');
  await dialog.locator('[data-kind="presets"][aria-current="true"]').waitFor();
  await page.keyboard.press('ArrowUp');
  await dialog.locator('[data-nostr-discover-add]:enabled').waitFor();
  assert.equal(await synth.getAttribute('aria-current'), 'true');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => ['ok', 'fail'].includes(window.__wubl.load?.phase));
  const { phase, msg } = await page.evaluate(() => window.__wubl.load);
  assert.equal(phase, 'ok', msg);
  await dialog.locator('[data-nostr-discover-preview]').click();
  await note(dialog, /previewing on/i);
  const preset = dialog.locator('[data-nostr-discover-preset]').filter({ hasText: /cedar/i });
  await preset.locator('[data-nostr-discover-preset-apply]').click();
  await note(dialog, /cedar on fuzzsaw/i);
  const { kind, params } = await page.evaluate(() => {
    const { kind, params } = window.__wubl.selectedTrack.instrument;
    return { kind, params: { ...params } };
  });
  assert.match(kind, /^naddr1/);
  assert.deepEqual([params.cutoff, params.level], [560, 1]);
  await preset.locator('[data-nostr-discover-preset-save]').click();
  await note(dialog, /saved cedar/i);
  await row(dialog, 'Older model').click();
  await dialog.locator('[data-nostr-discover-preset-apply]').click();
  await note(dialog, /sets nothing/i);
  await row(dialog, 'Cedar').click();
  await dialog.locator('[data-nostr-discover-preset-apply]').click();
  await note(dialog, /cedar on fuzzsaw/i);
  await dialog.locator('[data-nostr-discover-preset-save]').click();
  await note(dialog, /saved cedar/i);
}

async function recoverReads(page, dialog) {
  const song = row(dialog, 'Empty crossing');
  await song.click();
  const unavailable = dialog.locator('[data-discover-panel="error"]').getByRole('alert');
  assert.equal(await unavailable.innerText(), 'Song preview interrupted');
  const before = await page.evaluate(() => JSON.stringify(window.__wubl.project));
  await rejectSocialCall(page, 'open', 'Song download interrupted');
  const open = dialog.locator('[data-nostr-discover-open]');
  await open.click();
  await note(dialog, 'Song download interrupted');
  assert.ok(await open.isEnabled());
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.project)), before);
  await row(dialog, 'Second crossing').click();
  await dialog.locator('[data-discover-panel="song"]').waitFor();
  assert.equal(await unavailable.count(), 0);

  await rejectSocialCall(page, 'members', 'Pack lookup interrupted');
  await row(dialog, 'Outside').click();
  await dialog.getByText('none of its members were found on relays').waitFor();
  assert.equal(await dialog.locator('[data-nostr-discover-member]').count(), 0);
  // Reselecting the pack should ask again and restore the whole list.
  await song.click();
  await row(dialog, 'Outside').click();
  await dialog.locator('[data-nostr-discover-members="3"]').waitFor();
}

async function nestedPack(dialog) {
  await row(dialog, 'Outside').click();
  const action = verb => dialog.locator('[data-nostr-discover-member-open][data-act="' + verb + '"]');
  await action('add').click();
  await note(dialog, /fuzzsaw/i);
  await action('apply').click();
  await note(dialog, /cedar on fuzzsaw/i);
  await action('save').click();
  await note(dialog, /saved cedar/i);
  await action('open').click();
  await dialog.locator('[data-nostr-discover-pack][data-depth="1"]').waitFor();
  await action('song').waitFor();
  const mix = dialog.locator('[data-nostr-discover-member]').filter({ hasText: /crossing mix/i });
  await mix.getByText('this studio cannot open it').waitFor();
  assert.equal(await mix.getByRole('button').count(), 0);
  assert.ok(await action('open').isDisabled(), 'Nested packs cannot lead back into the parent');
  await action('song').click();
  await dialog.locator('[data-nostr-discover-note].bad').waitFor();
  await dialog.locator('[data-nostr-discover-pack-back]').click();
  await action('apply').waitFor();
  assert.equal(await dialog.locator('[data-nostr-discover-pack]').count(), 0);
}

async function previews(dialog) {
  await row(dialog, 'Unlisted members').click();
  await dialog.getByText('none of its members were found on relays').waitFor();
  await row(dialog, 'Night bus').click();
  const input = dialog.locator('[data-discover-seek]');
  await input.waitFor();
  await cancelSeek(input);
  assert.equal(await dialog.locator('[data-discover-toggle]').getAttribute('data-playing'), 'false');
  await row(dialog, 'Truncated demo').click();
  await dialog.locator('[data-discover-toggle]').click();
  await dialog.locator('[data-discover-panel]').getByRole('alert').waitFor();
}

async function profile(page, dialog) {
  await dialog.locator('[data-nostr-discover-profile]').click();
  const card = page.locator('[data-profile-card]');
  await card.locator('[data-profile-copy-npub]').filter({ hasText: /npub/ }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), npub);
  await page.locator('[data-profile-section="projects"]').click();
  const list = page.getByRole('listbox', { name: 'Projects' });
  const projects = list.getByRole('option');
  await projects.nth(1).waitFor();
  await list.press('ArrowDown');
  assert.equal(await projects.nth(1).getAttribute('aria-selected'), 'true');
  await list.press('ArrowUp');
  assert.equal(await projects.first().getAttribute('aria-selected'), 'true');
  await projects.first().dblclick();
  await page.locator('[data-profile-open-note].bad').waitFor();
  await card.getByRole('button', { name: 'DISCOVER' }).click();
  await dialog.waitFor();
  await dialog.press('Escape');
}

export async function exercise(page) {
  await rejectSocialCall(page, 'preview', 'Song preview interrupted', ':empty');
  await page.locator('[data-nostr-discover-open]').click();
  const dialog = page.locator('[data-nostr-discover]');
  await recoverReads(page, dialog);
  await filters(dialog);
  await instrument(page, dialog);
  await nestedPack(dialog);
  await previews(dialog);
  await profile(page, dialog);
  await browse(page);
  await review(page);
  await browserLibrary(page);
  await publishWithoutProject(page);
}
