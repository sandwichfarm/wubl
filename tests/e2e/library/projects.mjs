// FILE menu and PROJECTS (⌘O): the open project in the header, save versions, restore, project info, New from without
// overwriting the open project, Recent, duplicate, rename, tags, search, delete; EXPORT dialog: stems.
import { stat } from 'node:fs/promises';

export async function run({ page, ev, check, shots, join }) {
  page.on('dialog', (d) => d.accept());
  const names = () => page.$$eval('.projects tr[data-project] .nm', (els) => els.map((e) => e.textContent.trim()));
  const openPanel = async () => { await page.keyboard.press('Meta+o'); await page.waitForSelector('.projects'); await page.waitForTimeout(300); };
  const saveVersion = async (label) => {
    await page.click('.projects .actions >> text=SAVE VERSION');
    await page.fill('.projects .vname', label);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`.projects .ver >> text=${label}`);
  };
  const fileMenu = async () => { await page.click('.menu[data-menu="file"] .trig'); await page.waitForSelector('.menu[data-menu="file"] .pop'); };
  const openId = () => ev(() => localStorage.getItem('wubl.openProject'));

  // The song on screen is a project from the start, and the FILE button carries its name and save state.
  await page.waitForFunction(() => !!localStorage.getItem('wubl.openProject'), null, { timeout: 5000 });
  const song = await ev(() => window.__wubl.project.name);
  const trig = (await page.textContent('.menu[data-menu="file"] .trig')).trim();
  check('file: the FILE button shows the open project', trig.includes(song), trig);
  await page.waitForSelector('[data-save-state="saved"]', { timeout: 3000 }).catch(() => {});
  check('file: the save dot says saved', (await page.getAttribute('.menu[data-menu="file"] [data-save-state]', 'data-save-state')) === 'saved');

  await openPanel();
  check('projects: the song on screen is the open project', (await names()).includes(song), (await names()).join(','));
  const bpm0 = await ev(() => window.__wubl.project.bpm);
  await saveVersion('first groove');
  await ev(() => window.__wubl.edit((p) => ({ ...p, bpm: 91 })));
  await saveVersion('faster');
  const vers = await page.$$eval('.projects .ver', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  check('projects: two named versions, newest first', vers.length === 2 && vers[0].startsWith('v2 · faster') && vers[1].startsWith('v1 · first groove'), vers.join(' | '));

  await page.click('.projects [data-version="1"]');
  await page.click('.projects .actions >> text=RESTORE v1');
  await page.waitForSelector('.projects', { state: 'detached' });
  check('projects: restoring v1 brings its tempo back', (await ev(() => window.__wubl.project.bpm)) === bpm0, `bpm ${await ev(() => window.__wubl.project.bpm)}`);
  await ev(() => window.__wubl.undo());
  check('projects: one undo returns to what was on screen', (await ev(() => window.__wubl.project.bpm)) === 91);
  await ev(() => window.__wubl.redo());
  await ev(() => window.__wubl.edit((p) => ({ ...p, bpm: 91 })));

  // PROJECT INFO (⌘⇧I): tags and authors on the open song; the song's own facts read only.
  await page.keyboard.press('Meta+Shift+i');
  await page.waitForSelector('[data-project-info]');
  await page.fill('[data-project-info] [data-info="authors"]', 'ana, agent');
  await page.keyboard.press('Enter');
  await page.fill('[data-project-info] [data-info="tags"]', 'lofi');
  await page.keyboard.press('Enter');
  await page.fill('[data-project-info] [data-info="tags"]', 'night');
  await page.keyboard.press('Enter');
  await page.fill('[data-project-info] [data-info="about"]', 'The last tram out of the city: dusty keys, tape wobble, rain.');
  await page.click('[data-project-info] .top');
  await page.waitForTimeout(200);
  const meta = await ev(() => window.__wubl.project.meta);
  check('info: authors, tags and about land in the song', JSON.stringify(meta?.authors) === '["ana","agent"]' && JSON.stringify(meta?.tags) === '["lofi","night"]' && /tram/.test(meta?.about ?? ''), JSON.stringify(meta));
  const facts = await page.textContent('[data-project-info] .facts');
  check('info: the song facts show its bpm', facts.includes('91'), facts.replace(/\s+/g, ' ').slice(0, 120));
  await page.screenshot({ path: join(shots, 'project-info.png'), clip: { x: 900, y: 0, width: 540, height: 520 } });
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-project-info]', { state: 'detached' });
  await page.waitForTimeout(600); // the autosave writes the project

  // FILE menu with its submenus.
  await fileMenu();
  await page.hover('.menu[data-menu="file"] button[role=menuitem]:has-text("Export")');
  await page.waitForSelector('[data-submenu="Export"]');
  await page.screenshot({ path: join(shots, 'file-menu-export.png'), clip: { x: 760, y: 0, width: 680, height: 420 } });
  await page.hover('.menu[data-menu="file"] button[role=menuitem]:has-text("New from")');
  await page.waitForSelector('[data-submenu="New from"]');
  await page.screenshot({ path: join(shots, 'file-menu.png'), clip: { x: 760, y: 0, width: 680, height: 420 } });

  // The overwrite bug: FILE › New from › Demo song used to replace the song in the open project.
  const before = await openId();
  await page.click('[data-submenu="New from"] >> text=Demo song');
  await page.waitForFunction((id) => localStorage.getItem('wubl.openProject') !== id, before, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(900); // past the autosave
  const after = await openId();
  const kept = await ev(async (id) => {
    const db = await new Promise((r) => { const q = indexedDB.open('wubl'); q.onsuccess = () => r(q.result); });
    const get = (st, k) => new Promise((r) => { const q = db.transaction(st).objectStore(st).get(k); q.onsuccess = () => r(q.result); });
    const p = await get('projects', id);
    return { name: p?.name, bpm: p?.bpm, tags: p?.meta?.tags };
  }, before);
  check('file: New from › Demo song is a new project', !!after && after !== before, `${before} → ${after}`);
  check('file: the project that was open keeps its song', kept.name === song && kept.bpm === 91 && JSON.stringify(kept.tags) === '["lofi","night"]', JSON.stringify(kept));

  // FILE › Recent goes back to it.
  await fileMenu();
  await page.hover('.menu[data-menu="file"] button[role=menuitem]:has-text("Recent")');
  await page.click(`[data-submenu="Recent"] button:has-text("${song}")`);
  await page.waitForFunction((id) => localStorage.getItem('wubl.openProject') === id, before, { timeout: 5000 }).catch(() => {});
  check('file: Recent reopens the earlier project', (await openId()) === before && (await ev(() => window.__wubl.project.bpm)) === 91);

  await openPanel();
  await page.click(`.projects [data-project="${song}"]`);
  await page.click('.projects .actions >> text=DUPLICATE');
  await page.waitForSelector(`.projects [data-project="${song} copy"]`);
  await page.fill('.projects [data-info="title"]', 'acid sketch');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.projects [data-project="acid sketch"]');
  check('projects: duplicate + rename through TITLE', (await names()).includes('acid sketch') && (await names()).includes(song), (await names()).join(','));
  await page.fill('.projects [data-info="tags"]', 'acid');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.projects [data-tag="acid"]');
  await page.click('.projects [data-tag="lofi"]');
  await page.waitForTimeout(200);
  check('projects: a tag chip filters', JSON.stringify((await names()).sort()) === JSON.stringify(['acid sketch', song].sort()) && !(await names()).includes('late tram home'), (await names()).join(','));
  await page.click('.projects [data-tag="acid"]');
  await page.waitForTimeout(200);
  check('projects: two tag chips need both', JSON.stringify(await names()) === '["acid sketch"]', (await names()).join(','));
  await page.click('.projects .chip.clear');
  await page.fill('.projects .search', 'acid');
  await page.waitForTimeout(200);
  check('projects: search finds a tag', JSON.stringify(await names()) === '["acid sketch"]', (await names()).join(','));
  await page.fill('.projects .search', '');
  await page.waitForTimeout(200);
  await page.click(`.projects [data-project="${song}"]`);
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(shots, 'projects.png') });

  await page.click('.projects [data-project="acid sketch"]');
  await page.click('.projects .actions >> text=DELETE');
  await page.waitForTimeout(400);
  check('projects: delete', !(await names()).includes('acid sketch') && (await names()).includes(song), (await names()).join(','));
  await page.keyboard.press('Escape');
  await page.waitForSelector('.projects', { state: 'detached' });

  // EXPORT dialog: stems.
  await page.keyboard.press('Meta+e');
  await page.waitForSelector('.export');
  check('export: LOOP disabled without a loop brace', await page.isDisabled('.export button:has-text("LOOP")'));
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'STEMS', exact: true }).click();
  await page.click('.export button:has-text("0s")');
  const stemNames = await page.$$eval('[data-stem][aria-checked="true"]', (els) => els.map((e) => e.dataset.stem));
  await page.screenshot({ path: join(shots, 'export-stems.png') });
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  await page.click('[data-export-go]');
  await page.waitForSelector('[data-export-stage="done"]', { timeout: 120000 });
  const files = await Promise.all(downloads.map(async (d) => ({ name: d.suggestedFilename(), size: (await stat(await d.path())).size })));
  check('export: one WAV per track with an instrument', files.length === stemNames.length && stemNames.length >= 2, `${files.length} files for ${stemNames.length} tracks`);
  check('export: distinct names carrying the track names', new Set(files.map((f) => f.name)).size === files.length && stemNames.every((n) => files.some((f) => f.name.includes(n.replace(/\W+/g, '-')))), files.map((f) => f.name).join(' '));
  check('export: every stem the same length', files.length > 0 && files.every((f) => f.size === files[0].size && f.size > 44), files.map((f) => f.size).join(' '));
  const saved = await page.$$eval('[data-export-file]', (els) => els.map((e) => e.dataset.exportFile));
  check('export: the finished window lists the downloaded stems', saved.length === files.length && files.every((f) => saved.includes(f.name)));
  await page.click('[data-export-close]');
  await page.waitForSelector('[data-export-stage]', { state: 'detached' });
  check('export: CLOSE dismisses the finished export', !(await page.$('.export')));
}
