import assert from 'node:assert/strict';

export async function shortcut(page, key) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press(key);
}

export async function finder(page) {
  await shortcut(page, 'ControlOrMeta+k');
  const box = page.getByRole('dialog', { name: 'Find', exact: true });
  await box.waitFor();
  return box;
}

export async function find(page, title) {
  const box = await finder(page);
  await box.getByLabel('Find').fill(title);
  await box.getByText(title, { exact: true }).click();
  await box.waitFor({ state: 'hidden' });
}

export const fileButton = page => page.getByRole('button', { name: /^FILE ·/ });
export const layoutButton = page => page.getByRole('button', { name: 'Layout presets' });

export async function fileMenu(page, label, submenu) {
  await fileButton(page).click();
  if (submenu) await page.getByRole('menu').getByText(submenu, { exact: true }).click();
  await page.getByRole('menuitem').getByText(label, { exact: true }).click();
}

export async function context(page, target, label) {
  await target.click({ button: 'right' });
  const popup = page.locator('[data-context-menu]');
  await popup.getByRole('menuitem').getByText(label, { exact: true }).click();
  await popup.waitFor({ state: 'hidden' });
}

export async function dismiss(page, dialog) {
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
}

export async function download(page, start) {
  const [file] = await Promise.all([page.waitForEvent('download'), start()]);
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  await file.delete();
  assert.ok(chunks.length > 0);
  return { name: file.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

export async function ready(page, name) {
  await page.waitForFunction(title => {
    const s = window.__wubl;
    return s.project.name === title && s.saveState === 'saved' && s.devices.every(d => d.status === 'streaming');
  }, name, { timeout: 30000 });
}
