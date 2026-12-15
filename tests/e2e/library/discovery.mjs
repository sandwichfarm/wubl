// Sound discovery: BROWSER search over modules and presets, ▶ preview without touching the song,
// and the PRESET picker in PARAMS (INIT + yours, SAVE / SAVE AS / DELETE, ◀ ▶ step; applying is one undo step).
export async function run({ page, ev, check, shots, join }) {
  const info = await ev(() => {
    const st = window.__wubl;
    const t = st.project.tracks.findIndex((x) => x.instrument && st.hello(x.instrument)?.params.length >= 2 && !st.hello(x.instrument)?.voices);
    st.track = t; st.deviceSlot = 0;
    const ref = st.project.tracks[t].instrument;
    return { t, kind: ref.kind, id: ref.id, name: st.hello(ref).name, p0: st.hello(ref).params[0].id, spec: st.hello(ref).params[0] };
  });
  await page.waitForTimeout(200);
  const json = () => ev(() => JSON.stringify(window.__wubl.project));
  const search = page.locator('.search input[type=search]');
  check('discovery: BROWSER has a search field', await search.isVisible());
  await search.fill(info.kind);
  const hit = page.locator('.hits .hit', { hasText: info.kind }).first();
  check('discovery: search finds the module', await hit.isVisible(), info.kind);
  const before = await json();
  const undo0 = await ev(() => window.__wubl.undoCount);
  await hit.locator('button.pv').click();
  await page.waitForTimeout(1600);
  check('discovery: ▶ preview leaves the project unchanged', (await json()) === before && (await ev(() => window.__wubl.undoCount)) === undo0);
  await search.fill('');

  // ---- PRESET picker in PARAMS.
  const bar = page.locator(`.preset[data-preset="${info.kind}"]`).first();
  check('discovery: PARAMS shows a PRESET picker', await bar.isVisible());
  // Move one param off its default so the module no longer matches INIT.
  const off = info.spec.min + (info.spec.max - info.spec.min) * (info.spec.default > (info.spec.min + info.spec.max) / 2 ? 0.1 : 0.9);
  await ev(([id, p, v]) => window.__wubl.setParam(id, p, v), [info.id, info.p0, off]);
  await page.waitForTimeout(100);
  check('discovery: an edited module says EDITED', (await bar.locator('.pn').textContent()) === 'EDITED');
  await bar.locator('.pn').click();
  const menu = page.locator('.pmenu');
  check('discovery: picker lists INIT', (await menu.locator('.pi').allTextContents()).some((s) => s.includes('INIT')));
  await menu.locator('input').fill('boom room');
  await menu.locator('button', { hasText: 'SAVE AS' }).click();
  await page.waitForTimeout(100);
  check('discovery: SAVE AS adds BOOM ROOM (yours) and selects it', (await bar.locator('.pn').textContent()) === 'BOOM ROOM' && (await menu.locator('.pi.on').textContent()).includes('yours'));
  const stored = await ev((k) => localStorage.getItem(`wubl.presets.${k}`), info.kind);
  check('discovery: user presets are kept per module kind', !!stored && stored.includes('BOOM ROOM'), stored ?? '');
  // Search finds the preset too; screenshot with the search and the picker open, as in the mockup.
  await search.fill('boom');
  check('discovery: search finds your preset', await page.locator('.hits .hit', { hasText: 'BOOM ROOM' }).isVisible());
  await page.screenshot({ path: join(shots, 'discovery.png') });
  const before2 = await json();
  await page.locator('.hits .hit', { hasText: 'BOOM ROOM' }).locator('button.pv').click();
  await page.waitForTimeout(1600);
  check('discovery: previewing a preset leaves the project unchanged', (await json()) === before2);
  await search.fill('');

  // ◀ ▶ step: from BOOM ROOM, ▶ wraps to INIT. One undo step, values at default.
  const u1 = await ev(() => window.__wubl.undoCount);
  await bar.locator('button.ps[aria-label="Next preset"]').click();
  await page.waitForTimeout(100);
  const st1 = await ev(([id, p]) => { const st = window.__wubl; const d = st.project.tracks.flatMap((t) => [t.instrument, ...t.effects]).find((x) => x?.id === id); return { v: d.params[p], u: st.undoCount, label: st.history.at(-1)?.label }; }, [info.id, info.p0]);
  check('discovery: ▶ steps to INIT as one undo step', (await bar.locator('.pn').textContent()) === 'INIT' && st1.u === u1 + 1 && Math.abs(st1.v - info.spec.default) < 1e-9, JSON.stringify(st1));
  await bar.locator('button.ps[aria-label="Previous preset"]').click();
  await page.waitForTimeout(100);
  check('discovery: ◀ steps back to BOOM ROOM', (await bar.locator('.pn').textContent()) === 'BOOM ROOM');
  await ev(() => window.__wubl.undo());
  await page.waitForTimeout(100);
  check('discovery: undo goes back to INIT', (await bar.locator('.pn').textContent()) === 'INIT');
  await bar.locator('button.ps[aria-label="Previous preset"]').click();
  await menu.locator('button', { hasText: 'DELETE' }).click();
  await page.waitForTimeout(100);
  check('discovery: DELETE removes your preset', !(await menu.locator('.pi').allTextContents()).some((s) => s.includes('BOOM ROOM')) && !(await ev((k) => localStorage.getItem(`wubl.presets.${k}`), info.kind)));
}
