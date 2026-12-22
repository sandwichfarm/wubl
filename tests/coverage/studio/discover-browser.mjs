import assert from 'node:assert/strict';

const kind = page => page.evaluate(() => window.__wubl.selectedTrack.instrument.kind);

async function chooseBundled(page, browser) {
  const rows = browser.locator('button.row[data-menu]');
  const names = await rows.locator('.n').allTextContents();
  await browser.getByText('INSTRUMENTS', { exact: true }).click();
  const current = browser.locator('button.row.cur .n');
  await page.keyboard.press('ArrowDown');
  assert.equal(await current.innerText(), names[1]);
  await page.keyboard.press('ArrowUp');
  assert.equal(await current.innerText(), names[0]);
  await page.keyboard.press('Enter');
  assert.doesNotMatch(await kind(page), /^naddr/);
  const old = await kind(page);
  await rows.nth(1).click({ button: 'right' });
  await page.getByRole('menuitem').filter({ hasText: /Replace .*instrument/ }).click();
  assert.notEqual(await kind(page), old);
}

async function applySaved(page, browser) {
  const search = browser.getByRole('searchbox');
  await search.fill('no such instrument');
  await browser.getByText('nothing matches').waitFor();
  await search.fill('Cedar');
  const apply = browser.locator('button[title^="Apply CEDAR"]');
  await apply.click();
  assert.match(await page.evaluate(() => window.__wubl.status), /has no FUZZSAW/);
  await search.fill('FUZZSAW');
  await browser.locator('button.hn:not([title^="Apply"])').click();
  await page.waitForFunction(() => window.__wubl.hello(window.__wubl.selectedTrack.instrument)?.name === 'FUZZSAW');
  await apply.click();
  assert.equal(await page.evaluate(() => window.__wubl.selectedTrack.instrument.params.cutoff), 560);
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
}

export async function browse(page) {
  const browser = page.getByRole('region', { name: 'Browser' });
  const address = await kind(page);
  await chooseBundled(page, browser);
  await applySaved(page, browser);
  const field = browser.getByRole('textbox', { name: 'Module address' });
  await field.fill('invalid');
  await field.press('Enter');
  await browser.locator('[role="status"].fail').waitFor();
  assert.equal(await field.inputValue(), 'invalid');
  await browser.getByRole('button', { name: 'Dismiss' }).click();
  await field.fill(address);
  await browser.getByRole('button', { name: 'LOAD', exact: true }).click();
  await browser.locator('[role="status"].ok').waitFor();
  assert.equal(await field.inputValue(), '');
  assert.equal(await kind(page), address);
}
