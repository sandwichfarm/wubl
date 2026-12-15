// Projects panel (⌘O): save versions, restore, duplicate, rename, search, delete; EXPORT dialog: stems.
import { stat } from 'node:fs/promises';

export async function run({ page, ev, check, shots, join }) {
  page.on('dialog', (d) => d.accept());
  const names = () => page.$$eval('.projects .proj .nm', (els) => els.map((e) => e.textContent.trim()));
  const openPanel = async () => { await page.keyboard.press('Meta+o'); await page.waitForSelector('.projects'); await page.waitForTimeout(300); };
  const saveVersion = async (label) => {
    await page.click('.projects .foot >> text=SAVE VERSION');
    await page.fill('.projects .name', label);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`.projects .ver >> text=${label}`);
  };

  await openPanel();
  const song = await ev(() => window.__wubl.project.name);
  check('projects: the song on screen becomes the open project', (await names()).includes(song), (await names()).join(','));
  const bpm0 = await ev(() => window.__wubl.project.bpm);
  await saveVersion('first groove');
  await ev(() => window.__wubl.edit((p) => ({ ...p, bpm: 91 })));
  await saveVersion('faster');
  const vers = await page.$$eval('.projects .ver', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  check('projects: two named versions, newest first', vers.length === 2 && vers[0].startsWith('v2 · faster') && vers[1].startsWith('v1 · first groove'), vers.join(' | '));

  await page.click('.projects [data-version="1"]');
  await page.click('.projects .foot >> text=RESTORE');
  await page.waitForSelector('.projects', { state: 'detached' });
  check('projects: restoring v1 brings its tempo back', (await ev(() => window.__wubl.project.bpm)) === bpm0, `bpm ${await ev(() => window.__wubl.project.bpm)}`);
  await ev(() => window.__wubl.undo());
  check('projects: one undo returns to what was on screen', (await ev(() => window.__wubl.project.bpm)) === 91);
  await ev(() => window.__wubl.redo());

  await openPanel();
  await page.click(`.projects [data-project="${song}"]`);
  await page.click('.projects .foot >> text=DUPLICATE');
  await page.waitForSelector(`.projects [data-project="${song} copy"]`);
  await page.click('.projects .foot >> text=RENAME');
  await page.fill('.projects .name', 'acid sketch');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.projects [data-project="acid sketch"]');
  check('projects: duplicate + rename', (await names()).includes('acid sketch') && (await names()).includes(song), (await names()).join(','));
  await page.click(`.projects [data-project="${song}"]`);
  await page.fill('.projects .search', 'acid');
  await page.waitForTimeout(200);
  check('projects: search filters', JSON.stringify(await names()) === '["acid sketch"]', (await names()).join(','));
  await page.fill('.projects .search', '');
  await page.waitForTimeout(200);
  await page.click(`.projects [data-project="${song}"]`);
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(shots, 'projects.png') });

  await page.click('.projects [data-project="acid sketch"]');
  await page.click('.projects .foot >> text=DELETE');
  await page.waitForTimeout(400);
  check('projects: delete', !(await names()).includes('acid sketch') && (await names()).includes(song), (await names()).join(','));
  await page.keyboard.press('Escape');
  await page.waitForSelector('.projects', { state: 'detached' });

  // EXPORT dialog: stems.
  await page.keyboard.press('Meta+e');
  await page.waitForSelector('.export');
  check('export: LOOP disabled without a loop brace', await page.isDisabled('.export button:has-text("LOOP")'));
  await page.click('.export button:has-text("STEMS") >> nth=0');
  await page.click('.export button:has-text("0s")');
  const stemNames = await page.$$eval('.export .tr:not([disabled])', (els) => els.map((e) => e.dataset.stem));
  await page.screenshot({ path: join(shots, 'export-stems.png') });
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  await page.click('.export .foot .hot');
  for (let i = 0; i < 600 && downloads.length < stemNames.length; i++) await page.waitForTimeout(200);
  await page.waitForTimeout(500);
  const files = await Promise.all(downloads.map(async (d) => ({ name: d.suggestedFilename(), size: (await stat(await d.path())).size })));
  check('export: one WAV per track with an instrument', files.length === stemNames.length && stemNames.length >= 2, `${files.length} files for ${stemNames.length} tracks`);
  check('export: distinct names carrying the track names', new Set(files.map((f) => f.name)).size === files.length && stemNames.every((n) => files.some((f) => f.name.includes(n.replace(/\W+/g, '-')))), files.map((f) => f.name).join(' '));
  check('export: every stem the same length', files.length > 0 && files.every((f) => f.size === files[0].size && f.size > 44), files.map((f) => f.size).join(' '));
  check('export: the dialog closes after export', !(await page.$('.export')));
}
